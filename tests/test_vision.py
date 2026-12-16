"""视觉解析测试：名称→代码解析、JSON 提取、代码后处理、截图解析流程。"""
from unittest.mock import MagicMock, patch

import pytest

from zfundpilot import ai, fund_filter


def _image_bytes(fmt: str = "PNG", w: int = 100, h: int = 100, mode: str = "RGB") -> bytes:
    from io import BytesIO

    from PIL import Image

    color = (255, 0, 0) if mode == "RGB" else 128
    img = Image.new(mode, (w, h), color=color)
    buf = BytesIO()
    img.save(buf, format=fmt)
    return buf.getvalue()


def _png_bytes(w: int = 100, h: int = 100) -> bytes:
    return _image_bytes("PNG", w, h)

# ---------------------------------------------------------------------------
# resolve_fund_code / verify_fund_code
# ---------------------------------------------------------------------------
UNIVERSE = [
    {"code": "005827", "name": "易方达蓝筹精选混合", "type": "混合", "sector": "权益"},
    {"code": "005828", "name": "易方达蓝筹精选混合A", "type": "混合", "sector": "权益"},
    {"code": "005829", "name": "易方达蓝筹精选混合C", "type": "混合", "sector": "权益"},
    {"code": "003095", "name": "中欧医疗健康混合A", "type": "混合", "sector": "医疗"},
    {"code": "110011", "name": "易方达中小盘混合", "type": "混合", "sector": "权益"},
]


def _mock_universe():
    return patch("zfundpilot.fund_filter.load_fund_universe", return_value=UNIVERSE)


class TestResolveFundCode:
    def test_exact_match(self):
        with _mock_universe():
            r = fund_filter.resolve_fund_code("易方达蓝筹精选混合")
        assert r["status"] == "exact"
        assert r["code"] == "005827"

    def test_exact_match_with_class_suffix(self):
        with _mock_universe():
            r = fund_filter.resolve_fund_code("易方达蓝筹精选混合A")
        assert r["status"] == "exact"
        assert r["code"] == "005828"

    def test_multiple_candidates_substring(self):
        """「易方达蓝筹精选」是多个基金子串 → multiple。"""
        with _mock_universe():
            r = fund_filter.resolve_fund_code("易方达蓝筹精选")
        assert r["status"] == "multiple"
        assert len(r["candidates"]) >= 3

    def test_single_substring_match(self):
        """「中欧医疗健康」只匹配一只 → exact。"""
        with _mock_universe():
            r = fund_filter.resolve_fund_code("中欧医疗健康")
        assert r["status"] == "exact"
        assert r["code"] == "003095"

    def test_no_match(self):
        with _mock_universe():
            r = fund_filter.resolve_fund_code("完全不存在的基金名称")
        assert r["status"] == "none"
        assert r["code"] is None

    def test_class_suffix_normalization(self):
        """「易方达蓝筹精选混合D」→ 去掉 D 后精确匹配。"""
        with _mock_universe():
            r = fund_filter.resolve_fund_code("易方达蓝筹精选混合D")
        assert r["status"] == "exact"
        assert r["code"] == "005827"

    def test_empty_name(self):
        with _mock_universe():
            r = fund_filter.resolve_fund_code("")
        assert r["status"] == "none"

    def test_universe_empty(self):
        with patch("zfundpilot.fund_filter.load_fund_universe", return_value=[]):
            r = fund_filter.resolve_fund_code("易方达蓝筹精选混合")
        assert r["status"] == "none"


class TestVerifyFundCode:
    def test_valid_code(self):
        with _mock_universe():
            assert fund_filter.verify_fund_code("005827") is True

    def test_invalid_code(self):
        with _mock_universe():
            assert fund_filter.verify_fund_code("999999") is False

    def test_empty(self):
        with _mock_universe():
            assert fund_filter.verify_fund_code("") is False


# ---------------------------------------------------------------------------
# _extract_json_list
# ---------------------------------------------------------------------------
class TestExtractJsonList:
    def test_json_block(self):
        content = '```json\n[{"fund_name": "测试"}]\n```'
        assert ai._extract_json_list(content) == [{"fund_name": "测试"}]

    def test_bare_json(self):
        content = '[{"fund_name": "测试"}]'
        assert ai._extract_json_list(content) == [{"fund_name": "测试"}]

    def test_json_with_surrounding_text(self):
        content = '识别到以下交易：\n[{"fund_name": "测试"}]\n以上是结果。'
        assert ai._extract_json_list(content) == [{"fund_name": "测试"}]

    def test_not_json(self):
        assert ai._extract_json_list("这不是 JSON") is None

    def test_empty_array(self):
        assert ai._extract_json_list("[]") == []

    def test_object_not_array(self):
        # 单个对象不是数组 → None
        assert ai._extract_json_list('{"a": 1}') is None


# ---------------------------------------------------------------------------
# _resolve_codes
# ---------------------------------------------------------------------------
class TestResolveCodes:
    def test_valid_code_kept(self):
        items = [{"fund_name": "易方达蓝筹精选混合", "fund_code": "005827"}]
        with _mock_universe():
            result = ai._resolve_codes(items)
        assert result[0]["fund_code"] == "005827"
        assert result[0]["code_status"] == "exact"

    def test_invalid_code_discarded(self):
        """模型编造的 code 不在 universe → 丢弃，走名称匹配。"""
        items = [{"fund_name": "易方达蓝筹精选混合", "fund_code": "999999"}]
        with _mock_universe():
            result = ai._resolve_codes(items)
        assert result[0]["fund_code"] == "005827"
        assert result[0]["code_status"] == "exact"

    def test_no_code_resolve_by_name(self):
        items = [{"fund_name": "易方达蓝筹精选混合", "fund_code": None}]
        with _mock_universe():
            result = ai._resolve_codes(items)
        assert result[0]["fund_code"] == "005827"
        assert result[0]["code_status"] == "exact"

    def test_multiple_candidates(self):
        items = [{"fund_name": "易方达蓝筹精选", "fund_code": None}]
        with _mock_universe():
            result = ai._resolve_codes(items)
        assert result[0]["code_status"] == "multiple"
        assert result[0]["fund_code"] is None
        assert len(result[0]["candidates"]) >= 3

    def test_no_match(self):
        items = [{"fund_name": "不存在的基金", "fund_code": None}]
        with _mock_universe():
            result = ai._resolve_codes(items)
        assert result[0]["code_status"] == "none"
        assert result[0]["fund_code"] is None


# ---------------------------------------------------------------------------
# _compress_image（图片缩放）
# ---------------------------------------------------------------------------
class TestCompressImage:
    def _make_png(self, w: int, h: int) -> bytes:
        return _png_bytes(w, h)

    def test_resize_large_image(self):
        """超大图片缩到最长边 1280px。"""
        raw = self._make_png(2000, 1000)
        compressed, mime = ai._compress_image(raw)
        from io import BytesIO

        from PIL import Image
        img = Image.open(BytesIO(compressed))
        assert max(img.size) <= 1280
        assert mime == "image/jpeg"

    def test_small_image_not_enlarged(self):
        """小图不放大。"""
        raw = self._make_png(400, 300)
        compressed, mime = ai._compress_image(raw)
        from io import BytesIO

        from PIL import Image
        img = Image.open(BytesIO(compressed))
        assert img.size == (400, 300)

    def test_output_is_jpeg(self):
        """输出始终是 JPEG。"""
        raw = self._make_png(100, 100)
        compressed, mime = ai._compress_image(raw)
        assert mime == "image/jpeg"
        # JPEG magic bytes
        assert compressed[:3] == b"\xff\xd8\xff"

    def test_invalid_image_rejected(self):
        """非图片数据 → 拒绝，不把原始字节传给上游。"""
        with pytest.raises(ai._ImageValidationError, match="图片无法识别"):
            ai._compress_image(b"not an image")

    def test_oversized_image_rejected(self, monkeypatch):
        """像素总量超过上限 → 拒绝。"""
        monkeypatch.setattr(ai, "_MAX_IMAGE_PIXELS", 100)
        # 同时接管 Pillow 全局阈值：被测代码不会再写这个全局，
        # 由 monkeypatch 在用例结束后恢复，避免影响后续用例。
        monkeypatch.setattr(ai.Image, "MAX_IMAGE_PIXELS", 100)
        with pytest.raises(ai._ImageValidationError, match="图片像素过大"):
            ai._compress_image(self._make_png(20, 20))

    def test_webp_accepted(self):
        """WebP 在允许列表内，照常缩放并转 JPEG。"""
        compressed, mime = ai._compress_image(_image_bytes("WEBP", 2000, 1000))
        from io import BytesIO

        from PIL import Image
        img = Image.open(BytesIO(compressed))
        assert max(img.size) <= 1280
        assert mime == "image/jpeg"

    def test_unsupported_format_rejected(self):
        """GIF/BMP 等未列入白名单的格式 → 拒绝并提示支持的格式。"""
        with pytest.raises(ai._ImageValidationError, match="仅支持 PNG/JPEG/WebP"):
            ai._compress_image(_image_bytes("GIF"))

    def test_rgba_converted_to_rgb(self):
        """RGBA 透明通道转 RGB。"""
        from io import BytesIO

        from PIL import Image
        img = Image.new("RGBA", (100, 100), color=(255, 0, 0, 128))
        buf = BytesIO()
        img.save(buf, format="PNG")
        compressed, _ = ai._compress_image(buf.getvalue())
        result = Image.open(BytesIO(compressed))
        assert result.mode == "RGB"


# ---------------------------------------------------------------------------
# parse_screenshot
# ---------------------------------------------------------------------------
class TestParseScreenshot:
    def test_unconfigured(self):
        """未配置视觉模型 → 返回错误。"""
        with patch("zfundpilot.ai.config") as mock_cfg:
            mock_cfg.AI_VISION_BASE_URL = ""
            mock_cfg.AI_VISION_API_KEY = ""
            mock_cfg.AI_VISION_MODEL = ""
            r = ai.parse_screenshot(_png_bytes(), "transactions")
        assert r["ok"] is False
        assert "未配置" in r["error"]

    def test_invalid_image_rejected_before_upstream_call(self):
        """损坏图片不进入视觉模型请求。"""
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post") as mock_post:
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(b"not an image", "transactions")
        assert r == {"ok": False, "items": [], "error": "图片无法识别，仅支持 PNG/JPEG/WebP 截图"}
        mock_post.assert_not_called()

    def test_success_transactions_mode(self):
        """mock httpx → 返回解析列表。"""
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": '```json\n[{"fund_name": "易方达蓝筹精选混合", "fund_code": "005827", "action": "buy", "amount": 1000}]```'}}]
        }
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp), \
             _mock_universe():
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(_png_bytes(), "transactions")
        assert r["ok"] is True
        assert len(r["items"]) == 1
        assert r["items"][0]["fund_code"] == "005827"
        assert r["items"][0]["code_status"] == "exact"

    def test_success_holdings_mode(self):
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": '[{"fund_name": "易方达蓝筹精选混合", "fund_code": null, "shares": 500}]'}}]
        }
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp), \
             _mock_universe():
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(_png_bytes(), "holdings")
        assert r["ok"] is True
        assert r["items"][0]["fund_code"] == "005827"

    def test_user_hint_included_in_prompt(self):
        """user_hint 追加到视觉模型提示词。"""
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": '```json\n[{"fund_name": "易方达蓝筹精选混合", "fund_code": "005827", "action": "buy", "amount": 1000}]```'}}]
        }
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp) as mock_post, \
             _mock_universe():
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            ai.parse_screenshot(_png_bytes(), "transactions", user_hint="这是支付宝8月的购买记录")
        _, kwargs = mock_post.call_args
        body = kwargs["json"]
        prompt = body["messages"][0]["content"][0]["text"]
        assert "这是支付宝8月的购买记录" in prompt
        assert "以下是用户的补充说明，请优先参考" in prompt

    def test_api_error(self):
        mock_resp = MagicMock()
        mock_resp.status_code = 401
        mock_resp.text = "Unauthorized"
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp):
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(_png_bytes(), "transactions")
        assert r["ok"] is False
        assert "401" in r["error"]

    def test_unparseable_content(self):
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        mock_resp.json.return_value = {
            "choices": [{"message": {"content": "这不是JSON"}}]
        }
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp):
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(_png_bytes(), "transactions")
        assert r["ok"] is False
        assert "JSON" in r["error"]

    def test_generic_exception_sanitized(self):
        """未预期异常不应把内部细节回传给调用方。"""
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post",
                   side_effect=RuntimeError("secret internal detail")):
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.parse_screenshot(_png_bytes(), "transactions")
        assert r["ok"] is False
        assert r["error"] == "解析失败，请稍后重试"
        assert "secret internal detail" not in r["error"]


# ---------------------------------------------------------------------------
# test_vision_connection
# ---------------------------------------------------------------------------
class TestTestVisionConnection:
    def test_unconfigured(self):
        with patch("zfundpilot.ai.config") as mock_cfg:
            mock_cfg.AI_VISION_BASE_URL = ""
            mock_cfg.AI_VISION_API_KEY = ""
            mock_cfg.AI_VISION_MODEL = ""
            r = ai.test_vision_connection()
        assert r["ok"] is False

    def test_success(self):
        mock_resp = MagicMock()
        mock_resp.status_code = 200
        with patch("zfundpilot.ai.config") as mock_cfg, \
             patch("zfundpilot.ai.httpx.post", return_value=mock_resp):
            mock_cfg.AI_VISION_BASE_URL = "https://api.test.com/v1"
            mock_cfg.AI_VISION_API_KEY = "sk-test"
            mock_cfg.AI_VISION_MODEL = "test-vl"
            r = ai.test_vision_connection()
        assert r["ok"] is True
        assert r["model"] == "test-vl"


# ---------------------------------------------------------------------------
# _mark_duplicates（API 层重复交易检测）
# ---------------------------------------------------------------------------
class TestMarkDuplicates:
    def _call(self, items, existing_txs):
        from zfundpilot import api as api_module
        from zfundpilot.models import Transaction

        tx_objs = [Transaction(**{**tx, "id": i + 1}) for i, tx in enumerate(existing_txs)]
        with patch("zfundpilot.api.db") as mock_db:
            mock_db.get_transactions.return_value = tx_objs
            api_module._mark_duplicates(items)
        return items

    def test_duplicate_buy(self):
        """同基金同日同金额 → 重复。"""
        items = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": None}]
        existing = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": 500, "nav": 2.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is True

    def test_different_amount_not_duplicate(self):
        """同基金同日不同金额 → 非重复。"""
        items = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 2000.0, "shares": None}]
        existing = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": 500, "nav": 2.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is False

    def test_different_date_not_duplicate(self):
        """同基金不同日 → 非重复。"""
        items = [{"fund_code": "005827", "action": "buy", "date": "2026-01-02", "amount": 1000.0, "shares": None}]
        existing = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": 500, "nav": 2.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is False

    def test_duplicate_by_shares(self):
        """卖出按 shares 匹配。"""
        items = [{"fund_code": "005827", "action": "sell", "date": "2026-02-01", "amount": None, "shares": 200.0}]
        existing = [{"fund_code": "005827", "action": "sell", "date": "2026-02-01", "amount": 600.0, "shares": 200.0, "nav": 3.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is True

    def test_no_date_not_checked(self):
        """date 为 null → 不检测（is_duplicate=False）。"""
        items = [{"fund_code": "005827", "action": "buy", "date": None, "amount": 1000.0, "shares": None}]
        existing = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": 500, "nav": 2.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is False

    def test_no_existing_not_duplicate(self):
        """DB 无交易 → 全部非重复。"""
        items = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": None}]
        result = self._call(items, [])
        assert result[0]["is_duplicate"] is False

    def test_amount_tolerance(self):
        """金额 0.01 容差内 → 重复。"""
        items = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.005, "shares": None}]
        existing = [{"fund_code": "005827", "action": "buy", "date": "2026-01-01", "amount": 1000.0, "shares": 500, "nav": 2.0, "fee": 0}]
        result = self._call(items, existing)
        assert result[0]["is_duplicate"] is True
