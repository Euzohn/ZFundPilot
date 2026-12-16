"""全局配置与常量定义。

集中管理数据库路径、基金类型、风险阈值等，避免在各模块散落魔法值。
"""

from __future__ import annotations

import hashlib
import hmac
import ipaddress
import json
import logging
import os
import secrets as _secrets
import sys
import tempfile
import time
from zoneinfo import ZoneInfo

import bcrypt

logger = logging.getLogger(__name__)

# ---------------------------------------------------------------------------
# 路径配置
# ---------------------------------------------------------------------------
# 开发模式（src-layout）：从包目录上溯三级找到项目根（含 pyproject.toml）
# 安装模式：找不到 pyproject.toml 时退回 cwd，保证数据可写
_PACKAGE_DIR = os.path.dirname(os.path.abspath(__file__))
_SRC_DIR = os.path.dirname(_PACKAGE_DIR)
_PROJECT_ROOT = os.path.dirname(_SRC_DIR)
if not os.path.exists(os.path.join(_PROJECT_ROOT, "pyproject.toml")):
    _PROJECT_ROOT = os.getcwd()


def _default_base_dir() -> str:
    """默认数据根目录。

    源码/开发模式保持项目根（既有行为）；PyInstaller 冻结后安装目录通常
    只读（macOS .app、Windows Program Files），必须改用用户数据目录。
    显式 ``ZFUNDPILOT_HOME`` 始终优先。
    """
    if not getattr(sys, "frozen", False):
        return _PROJECT_ROOT
    if sys.platform == "darwin":
        return os.path.join(
            os.path.expanduser("~"), "Library", "Application Support", "ZFundPilot"
        )
    if sys.platform == "win32":
        appdata = os.environ.get("APPDATA") or os.path.expanduser("~")
        return os.path.join(appdata, "ZFundPilot")
    return os.path.join(os.path.expanduser("~"), ".zfundpilot")


BASE_DIR = os.environ.get("ZFUNDPILOT_HOME") or _default_base_dir()
DATA_DIR = os.path.join(BASE_DIR, "data")
DB_PATH = os.path.join(DATA_DIR, "fund.db")


def _chmod_private(path: str | os.PathLike[str], mode: int) -> None:
    """在 POSIX 上尽力收紧路径权限；Windows 交由 ACL 管理。"""
    if os.name != "posix":
        return
    try:
        os.chmod(os.fspath(path), mode)
    except OSError:
        logger.warning("无法设置数据路径权限：%s", path)


def secure_path(path: str | os.PathLike[str], mode: int) -> None:
    """收紧单个数据文件/目录权限，供数据库、备份和原子写复用。"""
    _chmod_private(path, mode)


def secure_data_permissions() -> None:
    """将 data 目录及其中已有文件收紧为仅当前用户可访问。

    目录 0700、普通文件 0600；跳过 data 内部的符号链接，避免 chmod 跟随到
    目录外。Windows 不使用 POSIX mode，保持系统 ACL 行为。
    """
    if os.name != "posix":
        return
    _chmod_private(DATA_DIR, 0o700)
    for root, dirs, files in os.walk(DATA_DIR):
        dirs[:] = [
            name for name in dirs
            if not os.path.islink(os.path.join(root, name))
        ]
        for name in dirs:
            _chmod_private(os.path.join(root, name), 0o700)
        for name in files:
            path = os.path.join(root, name)
            if not os.path.islink(path):
                _chmod_private(path, 0o600)


# 确保数据目录存在
os.makedirs(DATA_DIR, exist_ok=True)
secure_data_permissions()

# ---------------------------------------------------------------------------
# 业务常量
# ---------------------------------------------------------------------------
T1_CUTOFF_HOUR = 15  # T+1 确认截止小时（15:00 前用当日净值，之后用次日）

# 登录限流
LOGIN_WINDOW = 300       # 5 分钟滚动窗口
LOGIN_MAX_FAILURES = 5   # 窗口内最多失败次数
LOGIN_LOCKOUT = 900      # 锁定时间（15 分钟）

# AI httpx 超时（秒）
AI_TIMEOUT_TEST = 15       # 测试连接
AI_TIMEOUT_CHAT = 120      # 流式对话（最长，支持 tool call）
AI_TIMEOUT_VISION = 60     # 视觉模型解析
AI_TIMEOUT_VISION_TEST = 30  # 视觉模型测试连接

# CORS 允许的源（逗号分隔环境变量 ZFUNDPILOT_CORS_ORIGINS）
_CORS_RAW = os.environ.get("ZFUNDPILOT_CORS_ORIGINS", "")
CORS_ORIGINS: list[str] = (
    [o.strip() for o in _CORS_RAW.split(",") if o.strip()]
    if _CORS_RAW
    else ["http://localhost:5173", "http://127.0.0.1:5173"]
)


def _atomic_write(path: str, data: bytes) -> None:
    """原子写入文件：写临时文件 → os.replace，防止崩溃时目标文件损坏。"""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(path) or ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "wb") as f:
            f.write(data)
        os.replace(tmp, path)
        secure_path(path, 0o600)
    except BaseException:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise


# ---------------------------------------------------------------------------
# 基金分类
# ---------------------------------------------------------------------------
# 资产类型（对应 fund.md 的“资产持仓分布”）
FUND_TYPES = [
    "混合型",
    "指数型",
    "QDII",
    "债券型",
    "股票型",
    "其它",
]

# 权益类资产类型（用于风险判断，债券/货币不算权益）
EQUITY_LIKE_TYPES = {"混合型", "指数型", "股票型", "QDII"}


# ---------------------------------------------------------------------------
# 基准指数（用于组合收益对比）
# ---------------------------------------------------------------------------
# 代码 → 名称；数据源：新浪（ak.stock_zh_index_daily），持久化到 index_history 表
BENCHMARK_INDICES: dict[str, str] = {
    "000300": "沪深300",
    "000001": "上证指数",
    "399006": "创业板指",
}

# 宏观财富水位线（组合收益对比的补充基准）
# 代码 → 名称；数据源：国家统计局 CPI / 央行 M2（AkShare），持久化到 index_history 表
MACRO_INDICES: dict[str, str] = {
    "CPI": "CPI购买力",
    "M2": "M2财富排位",
}


# ---------------------------------------------------------------------------
# 购买渠道
# ---------------------------------------------------------------------------
# 常用渠道，UI 下拉用；用户也可自行输入其它渠道名
CHANNELS = [
    "支付宝",
    "理财通",
    "天天基金",
    "基金公司直销",
    "银行",
    "券商",
    "其它",
]
DEFAULT_CHANNEL = "支付宝"


# ---------------------------------------------------------------------------
# 风险阈值（可按需调整）
# ---------------------------------------------------------------------------
class RiskThresholds:
    # 单只基金占比
    SINGLE_FUND_WARN = 0.20   # 超过 20% 提示集中度偏高
    SINGLE_FUND_HIGH = 0.40   # 超过 40% 提示集中度过高

    # 债券等防守型资产占比
    BOND_MIN = 0.10           # 低于 10% 提示防守不足

    # QDII 海外暴露
    QDII_WARN = 0.30          # 超过 30% 提示海外/汇率风险

    # 权益类总占比
    EQUITY_WARN = 0.70        # 超过 70% 提示风格偏成长

    # 最大回撤
    DRAWDOWN_HIGH = -0.15     # 低于 -15% 高风险

    # 年化波动率
    VOLATILITY_HIGH = 0.25    # 超过 25% 波动偏高


class HealthThresholds:
    """组合体检 — 四维评分阈值。"""

    # ── 流动性 ──
    STABLE_WEIGHT_GOOD = 0.20    # 债券占比 ≥ 20% 流动性良好
    STABLE_WEIGHT_OK = 0.10      # ≥ 10% 及格
    STABLE_WEIGHT_MIN = 0.05     # < 5% 无缓冲
    DIVERSITY_COUNT = 5          # 持仓 ≥ 5 只额外加分

    # ── 评分定级 ──
    TIER_EXCELLENT = 80
    TIER_GOOD = 60
    TIER_FAIR = 40
    TIER_ATTENTION = 20

    # ── 收益维度 ──
    RETURN_POSITIVE = 15    # 年化正收益加分
    RETURN_BEAT_CPI = 15    # 跑赢通胀加分
    RETURN_NEGATIVE = -20   # 年化亏损扣分
    RETURN_DEEP_LOSS = -0.10


# ---------------------------------------------------------------------------
# 数据源配置
# ---------------------------------------------------------------------------
# 一年约 244 个交易日，用于年化换算
TRADING_DAYS_PER_YEAR = 244

# 净值获取失败时的最大重试次数
FETCH_MAX_RETRIES = 2


# ---------------------------------------------------------------------------
# 认证配置
# ---------------------------------------------------------------------------
# 用户名 + 密码存储在 data/auth.json 中。密码以 SHA-256 哈希保存，用户名明文。
# 首次启动时，若设置了 ZFUNDPILOT_PASSWORD 环境变量，则自动迁移到 auth.json。
# ZFUNDPILOT_USERNAME 环境变量可同时设置用户名（默认 "admin"）。
# 之后账户管理通过 API /api/auth/change-password、/api/auth/change-username 进行。
# 不设置密码时（默认），应用为开放访问（适合纯本地使用）。

AUTH_DATA_PATH = os.path.join(DATA_DIR, "auth.json")


def _hash_password_sha256(password: str) -> str:
    """SHA-256 哈希密码。"""
    return hashlib.sha256(password.encode()).hexdigest()


def _hash_password(password: str) -> str:
    """bcrypt 哈希密码（cost=12）。"""
    return bcrypt.hashpw(password.encode(), bcrypt.gensalt(rounds=12)).decode()


def verify_password(password: str, password_hash: str) -> bool:
    """验证密码与哈希是否匹配。

    bcrypt（$2b$）优先；回退 SHA-256 hex。常量时间比较。
    """
    if password_hash.startswith("$2b$"):
        try:
            return bcrypt.checkpw(password.encode(), password_hash.encode())
        except Exception:
            logger.debug("bcrypt 校验异常", exc_info=True)
            return False
    return hmac.compare_digest(_hash_password_sha256(password), password_hash)


def _load_auth_data() -> dict | None:
    """从 auth.json 读取认证数据。

    fail-closed：文件不存在返回 None（首次运行）；文件存在但损坏/不可读
    （JSONDecodeError/OSError/非对象 JSON）时抛 RuntimeError 拒绝启动——
    静默返回 None 会把已启用密码认证的系统降级为无密码开放访问。
    """
    if not os.path.exists(AUTH_DATA_PATH):
        return None
    try:
        with open(AUTH_DATA_PATH, encoding="utf-8") as f:
            data = json.load(f)
    except (json.JSONDecodeError, OSError) as exc:
        raise RuntimeError(
            f"认证文件 {AUTH_DATA_PATH} 损坏或不可读，拒绝启动以避免降级为"
            f"无密码开放访问。请修复或从备份恢复该文件"
            f"（确认要重置认证时才可删除后重启）：{exc}"
        ) from exc
    if not isinstance(data, dict):
        raise RuntimeError(
            f"认证文件 {AUTH_DATA_PATH} 内容不是 JSON 对象，拒绝启动以避免"
            f"降级为无密码开放访问。请修复或从备份恢复该文件"
        )
    return data


def _save_auth_data(data: dict) -> None:
    """原子写入 auth.json。"""
    _atomic_write(AUTH_DATA_PATH, json.dumps(data, indent=2).encode("utf-8"))


def _persist_auth() -> None:
    """将当前认证状态（用户名/密码哈希/签名密钥）写入 auth.json。"""
    _save_auth_data({
        "username": AUTH_USERNAME,
        "password_hash": AUTH_PASSWORD_HASH,
        "secret": AUTH_SECRET,
    })


def update_password(new_password: str) -> None:
    """更新密码哈希并刷新 token 签名密钥（使所有已有 token 立即失效）。"""
    global AUTH_PASSWORD_HASH, AUTH_SECRET
    AUTH_PASSWORD_HASH = _hash_password(new_password)
    AUTH_SECRET = _secrets.token_hex(32)
    _persist_auth()


def setup_auth(username: str, password: str) -> None:
    """首次设置用户名与密码（仅在尚未启用认证时调用）。"""
    global AUTH_USERNAME, AUTH_PASSWORD_HASH, AUTH_SECRET, AUTH_ENABLED
    AUTH_USERNAME = username
    AUTH_PASSWORD_HASH = _hash_password(password)
    AUTH_SECRET = _secrets.token_hex(32)
    AUTH_ENABLED = True
    _persist_auth()


def migrate_password_hash(new_password: str) -> None:
    """只更新密码哈希为 bcrypt，不刷新 AUTH_SECRET（不踢掉其他设备）。

    用于用户登录时从旧 SHA-256 无感升级为 bcrypt。
    """
    global AUTH_PASSWORD_HASH
    # bcrypt 上限 72 字节：超长密码的旧 SHA-256 账户登录校验能过，但升级
    # 会在 hashpw 抛异常把成功登录变成 500。保持原哈希（登录仍可用），
    # 用户经 change-password 改短密码后自然完成升级。
    if len(new_password.encode("utf-8")) > 72:
        logger.warning("密码超过 bcrypt 72 字节上限，跳过 SHA-256 → bcrypt 自动升级")
        return
    AUTH_PASSWORD_HASH = _hash_password(new_password)
    _persist_auth()


def update_username(new_username: str) -> None:
    """更新用户名并刷新 token 签名密钥（使所有已有 token 立即失效）。"""
    global AUTH_USERNAME, AUTH_SECRET
    AUTH_USERNAME = new_username
    AUTH_SECRET = _secrets.token_hex(32)
    _persist_auth()


# 初始化：优先从 auth.json 读取，回退到环境变量（首次迁移）
_auth_data = _load_auth_data()
_env_password = os.environ.get("ZFUNDPILOT_PASSWORD", "")
_env_username = os.environ.get("ZFUNDPILOT_USERNAME", "")
_env_secret = os.environ.get("ZFUNDPILOT_SECRET", "")

if _auth_data and _auth_data.get("password_hash"):
    AUTH_PASSWORD_HASH: str = _auth_data["password_hash"]
    AUTH_SECRET: str = _auth_data.get("secret", "") or _env_secret or _env_password
    # 迁移：已有 auth.json 但无 username → 默认 "admin"
    AUTH_USERNAME: str = _auth_data.get("username", "") or _env_username or "admin"
    if "username" not in _auth_data:
        _persist_auth()
elif _env_password:
    AUTH_PASSWORD_HASH = _hash_password(_env_password)
    AUTH_SECRET = _env_secret or _secrets.token_hex(32)
    AUTH_USERNAME = _env_username or "admin"
    _persist_auth()
else:
    AUTH_PASSWORD_HASH = ""
    AUTH_SECRET = ""
    AUTH_USERNAME = ""

# 是否启用认证
AUTH_ENABLED = bool(AUTH_PASSWORD_HASH)

# 桌面客户端（Electron）启动 sidecar 时注入的一次性令牌。设置后所有 /api/*
# 请求必须携带 X-Desktop-Token（OPTIONS 预检除外），用于阻断本机其他进程/
# 恶意网页对 127.0.0.1 端口的 CSRF / DNS-rebinding 访问；/api/auth/desktop-probe
# 例外：无认证可达，只回 challenge 的 HMAC proof（不接收也不泄露令牌），
# 因此该令牌必须保持高熵。服务器不设置该变量。
DESKTOP_TOKEN = os.environ.get("ZFUNDPILOT_DESKTOP_TOKEN", "")

# token 有效期（秒），默认 7 天
AUTH_TOKEN_MAX_AGE = 7 * 24 * 3600

# ---------------------------------------------------------------------------
# Agent 写能力总开关
# ---------------------------------------------------------------------------
# 环境变量 ZFUNDPILOT_AGENT_WRITE_ENABLED 有两种语义：
#   1/true/yes/on  → 仅作为数据库无记录时的首次启动默认值（AGENT_WRITE_ENV_DEFAULT）
#   0/false/no/off → 强制锁定关闭（AGENT_WRITE_ENV_LOCKED，设置页不可开启），用作紧急刹车
#   空/未设置      → 两者都为 False，默认关闭但仍可在设置页开启
# 日常开关由设置页维护（preferences 表 key=agent_write_enabled），运行时有效值见
# AGENT_WRITE_ENABLED（启动时由 apply_agent_write_preference 依据 DB 记录解析）。
AGENT_WRITE_PREF_KEY = "agent_write_enabled"

_ENV_AGENT_WRITE = os.environ.get(
    "ZFUNDPILOT_AGENT_WRITE_ENABLED", ""
).strip().lower()
AGENT_WRITE_ENV_LOCKED = _ENV_AGENT_WRITE in {"0", "false", "no", "off"}
AGENT_WRITE_ENV_DEFAULT = _ENV_AGENT_WRITE in {"1", "true", "yes", "on"}

# 运行时有效值：进程启动后由 apply_agent_write_preference 依据 DB 记录覆盖。
AGENT_WRITE_ENABLED = AGENT_WRITE_ENV_DEFAULT and not AGENT_WRITE_ENV_LOCKED


def resolve_agent_write_enabled(
    stored: str | None, *, env_locked: bool, env_default: bool
) -> bool:
    """解析 Agent 写能力的有效值（优先级从高到低）：

    1. env_locked（紧急刹车 0/false/no/off）→ 强制 False；
    2. 数据库偏好记录 stored（"true"/"false" 等）；
    3. env_default（首次启动默认值 1/true/yes/on）。
    """
    if env_locked:
        return False
    if stored is not None:
        return stored.strip().lower() in {"1", "true", "yes", "on"}
    return env_default


def apply_agent_write_preference(stored: str | None) -> bool:
    """把偏好解析结果应用到运行时全局 AGENT_WRITE_ENABLED 并返回。"""
    global AGENT_WRITE_ENABLED
    AGENT_WRITE_ENABLED = resolve_agent_write_enabled(
        stored,
        env_locked=AGENT_WRITE_ENV_LOCKED,
        env_default=AGENT_WRITE_ENV_DEFAULT,
    )
    return AGENT_WRITE_ENABLED


# ---------------------------------------------------------------------------
# 审计日志保留期（设置页可配）
# ---------------------------------------------------------------------------
# preferences 表 key=audit_retention_days；未设置时用默认 90 天。
# 下限 30 天：历史补记防重（proposal_service._executed_plan_trade_exists）
# 依赖审计中的 auto_invest_execute 覆盖 7 天补记窗口，30 天为审批/操作留足余量；
# 低于下限会破坏防重契约，故 API 与解析器双重把关。
AUDIT_RETENTION_PREF_KEY = "audit_retention_days"
AUDIT_RETENTION_DEFAULT_DAYS = 90
AUDIT_RETENTION_MIN_DAYS = 30
AUDIT_RETENTION_MAX_DAYS = 3650


def resolve_audit_retention_days(stored: str | None) -> int:
    """解析审计保留期有效值：缺失/非法/越界的存量值一律退回默认。

    正常写入经 API 校验必在 [MIN, MAX] 内；此处兜底防手工改库或旧版本
    残留值导致清理窗口过小（破坏补记防重）或过大。
    """
    if stored is None:
        return AUDIT_RETENTION_DEFAULT_DAYS
    try:
        value = int(stored.strip())
    except (ValueError, AttributeError):
        return AUDIT_RETENTION_DEFAULT_DAYS
    if not (AUDIT_RETENTION_MIN_DAYS <= value <= AUDIT_RETENTION_MAX_DAYS):
        return AUDIT_RETENTION_DEFAULT_DAYS
    return value


# ---------------------------------------------------------------------------
# Agent 可信单笔直记额度（F0）
# ---------------------------------------------------------------------------
def _env_positive_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    try:
        value = int(raw) if raw else default
    except ValueError:
        return default
    return value if value >= 1 else default


def _env_positive_float(name: str, default: float) -> float:
    raw = os.environ.get(name, "").strip()
    try:
        value = float(raw) if raw else default
    except ValueError:
        return default
    return value if value > 0 else default


# 单笔金额上限：超过时直记转审批（或拒绝），不再直接写账本。
AGENT_TX_MAX_AMOUNT = _env_positive_float(
    "ZFUNDPILOT_AGENT_TX_MAX_AMOUNT", 500_000.0)
# 每 Token 每日笔数（含降级为提案的请求，防止用降级刷提案）。
AGENT_TX_DAILY_COUNT = _env_positive_int(
    "ZFUNDPILOT_AGENT_TX_DAILY_COUNT", 10)
# 每 Token 每日直写金额合计。
AGENT_TX_DAILY_AMOUNT = _env_positive_float(
    "ZFUNDPILOT_AGENT_TX_DAILY_AMOUNT", 1_000_000.0)

# 信任代理网段（用于登录限流时安全读取 X-Forwarded-For 头）
# 逗号分隔 CIDR，支持 IPv4/IPv6（与 _get_client_ip 的 IPv6 识别配套），
# 默认空 = 不信任任何代理
def _parse_trusted_proxies(
    raw: str,
) -> list[ipaddress.IPv4Network | ipaddress.IPv6Network]:
    """解析逗号分隔的信任代理网段；非法 CIDR 抛 ValueError（启动即暴露配置错误）。"""
    return [
        ipaddress.ip_network(cidr.strip())
        for cidr in raw.split(",")
        if cidr.strip()
    ]


TRUSTED_PROXIES: list[ipaddress.IPv4Network | ipaddress.IPv6Network] = (
    _parse_trusted_proxies(os.environ.get("ZFUNDPILOT_TRUSTED_PROXIES", ""))
)


# ---------------------------------------------------------------------------
# AI 投顾配置
# ---------------------------------------------------------------------------
# AI 配置存储在 data/ai_config.json 中。
# 支持 OpenAI 兼容 API（OpenAI / 智谱 / Kimi / 通义千问 / DeepSeek 等）。
# 联网搜索根据 base_url 自动识别提供商格式。

AI_CONFIG_PATH = os.path.join(DATA_DIR, "ai_config.json")


def _load_ai_config() -> dict:
    if not os.path.exists(AI_CONFIG_PATH):
        return {}
    try:
        with open(AI_CONFIG_PATH, encoding="utf-8") as f:
            data = json.load(f)
        # 解密 api_key（加密格式 enc:<token>，旧版明文自动兼容）
        from . import crypto
        if data.get("api_key"):
            data["api_key"] = crypto.decrypt(data["api_key"])
        if data.get("vision_api_key"):
            data["vision_api_key"] = crypto.decrypt(data["vision_api_key"])
        return data
    except (json.JSONDecodeError, OSError):
        return {}


def _read_raw_ai_config() -> dict:
    """读取原始 ai_config.json（不解密），失败返回空 dict。"""
    try:
        with open(AI_CONFIG_PATH, encoding="utf-8") as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (json.JSONDecodeError, OSError):
        return {}


def _save_ai_config(data: dict) -> None:
    """加密敏感字段后落盘。

    传入空字符串通常表示“未改动”或“解密失败”（API 语义中空值即保留原值），
    此时保留磁盘上已有的密文，避免把已加密的 Key 覆盖为空。
    """
    from . import crypto
    to_save = dict(data)
    if not to_save.get("api_key") or not to_save.get("vision_api_key"):
        old = _read_raw_ai_config()
        for field in ("api_key", "vision_api_key"):
            if not to_save.get(field) and old.get(field):
                to_save[field] = old[field]
    # 仅加密尚未加密的明文；从磁盘保留的旧值已是 enc: 密文，跳过以免二次加密
    for field in ("api_key", "vision_api_key"):
        value = to_save.get(field)
        if value and not crypto.is_encrypted(value):
            to_save[field] = crypto.encrypt(value)
    _atomic_write(AI_CONFIG_PATH, json.dumps(to_save, indent=2).encode("utf-8"))


def update_ai_config(base_url: str, api_key: str, model: str, web_search: bool, custom_prompt: str = "") -> None:
    """更新 AI 配置（内存 + 持久化）。"""
    global AI_BASE_URL, AI_API_KEY, AI_MODEL, AI_WEB_SEARCH, AI_CUSTOM_PROMPT
    AI_BASE_URL = base_url
    AI_API_KEY = api_key
    AI_MODEL = model
    AI_WEB_SEARCH = web_search
    AI_CUSTOM_PROMPT = custom_prompt
    _save_ai_config({
        "base_url": base_url,
        "api_key": api_key,
        "model": model,
        "web_search": web_search,
        "custom_prompt": custom_prompt,
        "vision_base_url": AI_VISION_BASE_URL,
        "vision_api_key": AI_VISION_API_KEY,
        "vision_model": AI_VISION_MODEL,
    })


def update_vision_config(base_url: str, api_key: str, model: str) -> None:
    """更新视觉模型配置（内存 + 持久化）。视觉模型独立于对话 AI，用于截图解析。"""
    global AI_VISION_BASE_URL, AI_VISION_API_KEY, AI_VISION_MODEL
    AI_VISION_BASE_URL = base_url
    AI_VISION_API_KEY = api_key
    AI_VISION_MODEL = model
    _save_ai_config({
        "base_url": AI_BASE_URL,
        "api_key": AI_API_KEY,
        "model": AI_MODEL,
        "web_search": AI_WEB_SEARCH,
        "custom_prompt": AI_CUSTOM_PROMPT,
        "vision_base_url": base_url,
        "vision_api_key": api_key,
        "vision_model": model,
    })


_ai_config = _load_ai_config()
AI_BASE_URL: str = _ai_config.get("base_url", "")
AI_API_KEY: str = _ai_config.get("api_key", "")
AI_MODEL: str = _ai_config.get("model", "")
AI_WEB_SEARCH: bool = _ai_config.get("web_search", True)
AI_CUSTOM_PROMPT: str = _ai_config.get("custom_prompt", "")
# 视觉模型配置（独立于对话 AI，用于截图解析交易/持仓）
AI_VISION_BASE_URL: str = _ai_config.get("vision_base_url", "")
AI_VISION_API_KEY: str = _ai_config.get("vision_api_key", "")
AI_VISION_MODEL: str = _ai_config.get("vision_model", "")


# ---------------------------------------------------------------------------
# 定时任务配置
# ---------------------------------------------------------------------------
# 应用时区，供定时任务和显式指定时区的 datetime 使用。
TIMEZONE_STR = os.environ.get("ZFUNDPILOT_TIMEZONE", "Asia/Shanghai")
TIMEZONE = ZoneInfo(TIMEZONE_STR)
# 支持 tzset() 的平台将进程本地时间（包括 SQLite localtime）同步到应用时区。
# Windows 原生 CPython 缺少该接口，本地时间仍取决于宿主机。
if hasattr(time, "tzset"):
    os.environ["TZ"] = TIMEZONE_STR
    time.tzset()

# 净值自动更新 cron 表达式，默认工作日 21:00
# 可通过 ZFUNDPILOT_NAV_CRON 环境变量覆盖
NAV_CRON = os.environ.get("ZFUNDPILOT_NAV_CRON", "0 21 * * 1-5")
