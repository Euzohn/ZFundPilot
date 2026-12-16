"""构建供应链不可变引用回归测试。"""
from __future__ import annotations

import re
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKFLOW_DIR = ROOT / ".github" / "workflows"


def _workflow_files() -> list[Path]:
    return sorted(
        [*WORKFLOW_DIR.glob("*.yml"), *WORKFLOW_DIR.glob("*.yaml")]
    )


def test_dockerfile_uses_immutable_base_images_and_verified_package_sources():
    raw = (ROOT / "Dockerfile").read_text(encoding="utf-8")
    # 只看指令行，注释里会提到被禁用的写法（如“不使用 trusted=yes”）
    dockerfile = "\n".join(
        line for line in raw.splitlines() if not line.lstrip().startswith("#")
    )

    assert "--trusted-host" not in dockerfile
    assert "trusted=yes" not in dockerfile
    assert "registry.npmmirror.com" not in dockerfile
    assert "mirrors.aliyun.com/pypi" not in dockerfile

    images = re.findall(r"^FROM\s+(\S+)", raw, flags=re.MULTILINE)
    assert images
    for image in images:
        assert re.search(r"@sha256:[0-9a-f]{64}$", image), image

    # 依赖源必须可配置（默认官方，国内用 build-arg 加速），不允许硬编码第三方源
    for arg in ("PIP_INDEX_URL", "NPM_REGISTRY"):
        assert re.search(rf"^ARG {arg}=$", dockerfile, flags=re.MULTILINE), arg


def test_github_actions_are_pinned_to_commit_shas():
    assert WORKFLOW_DIR.is_dir()
    workflows = _workflow_files()
    assert workflows

    for workflow in workflows:
        for line_number, line in enumerate(
            workflow.read_text(encoding="utf-8").splitlines(), start=1
        ):
            stripped = line.strip()
            if not stripped.startswith("uses:"):
                continue
            ref = stripped.split("uses:", 1)[1].strip()
            # 本地 action 与 docker:// 引用没有上游提交可钉，跳过
            if ref.startswith("./") or ref.startswith("docker://"):
                continue
            assert re.search(r"@[0-9a-f]{40}(?:\s+#.*)?$", ref), (
                f"{workflow.name}:{line_number}: {ref}"
            )


def test_workflows_default_to_read_only_permissions():
    assert WORKFLOW_DIR.is_dir()
    workflows = _workflow_files()
    assert workflows

    for workflow in workflows:
        text = workflow.read_text(encoding="utf-8")
        # 顶层 permissions 块（2 空格缩进的条目），job 级覆盖写在更深缩进处
        block = re.search(r"^permissions:\n((?:[ ]{2}\S.*\n)+)", text, flags=re.MULTILINE)
        assert block, f"{workflow.name}: 缺少顶层 permissions"
        assert "contents: read" in block.group(1), workflow.name
        assert "contents: write" not in block.group(1), workflow.name
