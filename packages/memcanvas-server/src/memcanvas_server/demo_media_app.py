"""Multimodal engineering demo seeder (Video + Music App)."""

from __future__ import annotations

import hashlib
from pathlib import Path

from memcanvas.domain.models import (
    Attachment,
    CapsuleContract,
    ContractCaveat,
    ContractClaim,
)
from memcanvas.engine.artifacts import compute_code_ref_fingerprint
from memcanvas.workspace import MemCanvasWorkspace

from memcanvas_server.demo_media_app_assets import (
    MEDIA_APP_LAYOUTS,
    MINI_PLAYER_HTML,
    PLAYBACK_CONTROLLER_TS,
    PLAYER_UI_SVG,
)


def _write_demo_artifacts(workspace_dir: Path) -> tuple[str, str, str, str]:
    artifacts_dir = workspace_dir / "artifacts"
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    svg_bytes = PLAYER_UI_SVG.encode("utf-8")
    (artifacts_dir / "player_ui_mockup.svg").write_bytes(svg_bytes)
    svg_sha = hashlib.sha256(svg_bytes).hexdigest()

    html_bytes = MINI_PLAYER_HTML.encode("utf-8")
    (artifacts_dir / "mini_player_preview.html").write_bytes(html_bytes)
    html_sha = hashlib.sha256(html_bytes).hexdigest()

    code_path = artifacts_dir / "playback_controller.ts"
    code_path.write_text(PLAYBACK_CONTROLLER_TS, encoding="utf-8")
    code_sha, code_excerpt, _ = compute_code_ref_fingerprint(code_path, 1, 36)
    return svg_sha, html_sha, code_sha, code_excerpt


def _seed_playback_engine(
    ws: MemCanvasWorkspace, actor_id: str, code_sha: str, code_excerpt: str
):
    c_eng = ws.canvas.create_canvas(
        actor_id,
        "统一音视频播放内核",
        canvas_id="media_playback_engine",
        description="视频硬解 + 后台音乐无缝续播内核设计、参照开源库与核心源码映射。",
    )
    _, r = ws.canvas.upsert_node(
        actor_id, c_eng.id, expected_rev=0, node_id="n_ref_media3", kind="reference",
        title="开源参照：androidx/media3 (ExoPlayer)",
        content="复用 Media3 的 MediaSession + HLS/DASH 自适应码率管线与锁屏媒体控键集成。",
        progress="verified",
        attachments=[Attachment(
            id="att_media3", type="repo", title="androidx/media3",
            uri="https://github.com/androidx/media3",
            excerpt="Android official media playback engine supporting ExoPlayer & MediaSession.",
        )],
    )
    _, r = ws.canvas.upsert_node(
        actor_id, c_eng.id, expected_rev=r, node_id="n_ref_just_audio", kind="reference",
        title="开源参照：ryanheise/just_audio",
        content="借鉴其跨平台音频播放队列、无缝切歌（Gapless）与后台 AudioService 架构。",
        progress="verified",
        attachments=[Attachment(
            id="att_just_audio", type="repo", title="ryanheise/just_audio",
            uri="https://github.com/ryanheise/just_audio",
            excerpt="Feature-rich audio player with gapless playlists and background audio hooks.",
        )],
    )
    _, r = ws.canvas.upsert_node(
        actor_id, c_eng.id, expected_rev=r, node_id="n_dec_unified_fsm", kind="decision",
        title="音视频共用单实例 PlaybackStateMachine",
        content=(
            "不拆两套播放器；通过统一状态机管理视频 Surface 卸载与音频焦点接管，"
            "切后台续播零中断。"
        ),
        progress="verified",
    )
    _, r = ws.canvas.upsert_node(
        actor_id, c_eng.id, expected_rev=r, node_id="n_ev_ios_bg", kind="evidence",
        title="约束红线：iOS 后台音频保活策略",
        content=(
            "iOS 切后台超过 30s 若未声明 UIBackgroundModes=audio 并保持 AVAudioSession "
            "活跃会被系统挂起。"
        ),
        source_ref="apple://AVAudioSession#background-modes",
        progress="verified",
    )
    _, r = ws.canvas.upsert_node(
        actor_id, c_eng.id, expected_rev=r, node_id="n_code_controller", kind="artifact",
        title="核心源码：UnifiedPlaybackController.ts",
        content="实现前台视频到后台纯音频模式的无缝切换与音频焦点持有状态机。",
        progress="verified",
        attachments=[Attachment(
            id="att_ctrl_ts", type="code_ref", title="playback_controller.ts",
            uri="artifacts/playback_controller.ts", mime_type="text/typescript",
            line_start=1, line_end=36, sha256=code_sha, excerpt=code_excerpt,
        )],
    )
    _, r = ws.canvas.link_nodes_batch(
        actor_id, c_eng.id, expected_rev=r,
        links=[
            {
                "src_ref": "media_playback_engine@HEAD:n_dec_unified_fsm",
                "dst_ref": "media_playback_engine@HEAD:n_ref_media3",
                "relation": "references",
                "rationale": "复用 MediaSession 与自适应流管线设计",
            },
            {
                "src_ref": "media_playback_engine@HEAD:n_dec_unified_fsm",
                "dst_ref": "media_playback_engine@HEAD:n_ref_just_audio",
                "relation": "references",
                "rationale": "借鉴无缝音乐播放队列设计",
            },
            {
                "src_ref": "media_playback_engine@HEAD:n_ev_ios_bg",
                "dst_ref": "media_playback_engine@HEAD:n_dec_unified_fsm",
                "relation": "qualifies",
                "rationale": "必须满足 iOS 后台音频保活与 Surface 释放约束",
            },
            {
                "src_ref": "media_playback_engine@HEAD:n_code_controller",
                "dst_ref": "media_playback_engine@HEAD:n_dec_unified_fsm",
                "relation": "implements",
                "rationale": "状态机核心实现与音频焦点切换逻辑",
            },
        ],
    )
    cap_eng, _ = ws.composition.pack_canvas(
        actor_id, c_eng.id,
        CapsuleContract(
            purpose="统一音视频播放内核（已落地状态机源码与 iOS 后台保活约束）",
            key_claims=[ContractClaim(
                statement="单实例状态机统一驱动 4K 视频与后台无断音续播",
                evidence_node_ids=["n_dec_unified_fsm", "n_code_controller"],
            )],
            caveats_and_assumptions=[ContractCaveat(
                condition="iOS 必须声明 audio 后台模式并在切后台时卸载视频渲染 Surface",
                source_node_ids=["n_ev_ios_bg"],
            )],
            exported_node_ids=["n_dec_unified_fsm", "n_code_controller"],
        ),
        expected_rev=r,
        commit_msg="pack unified playback engine v1",
    )
    return cap_eng


def _seed_arch_canvas(
    ws: MemCanvasWorkspace, actor_id: str, cap_eng_id: str, svg_sha: str, html_sha: str
) -> None:
    c_arch = ws.canvas.create_canvas(
        actor_id, "视频 + 听歌 App 总架构", canvas_id="media_app_arch",
        description="渐进式工程架构总览：顶层模块、UI 原型缩略图、交互原型、源码与子系统胶囊。",
    )
    cap_node, r_a = ws.composition.import_capsule(
        actor_id, c_arch.id, cap_eng_id, expected_rev=0, node_id="cap_playback"
    )
    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="cap_playback", kind="capsule",
        title=cap_node.title, content=cap_node.content, progress="verified",
        metadata={**cap_node.metadata, "zone": "core", "extension_point": "PlaybackAdapter"},
    )
    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="m_ui_layer", kind="module",
        title="前端交互层（视频流 + 音乐页）",
        content="统一导航容器、自适应全屏播放器与全局底部悬浮迷你音乐栏（初始骨架）。",
        progress="planned", metadata={"zone": "entry"},
    )
    _, r_a = ws.canvas.link_nodes_batch(
        actor_id, c_arch.id, expected_rev=r_a,
        links=[{
            "src_ref": "media_app_arch@HEAD:m_ui_layer",
            "dst_ref": "media_app_arch@HEAD:cap_playback",
            "relation": "depends_on",
            "rationale": "UI 层订阅播放内核状态机与进度流",
        }],
    )
    _, r_a = ws.canvas.commit_snapshot(
        actor_id, c_arch.id, expected_rev=r_a, commit_msg="M0 核心播放骨架"
    )

    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="m_ui_layer", kind="module",
        title="前端交互层（视频流 + 音乐页）",
        content="统一导航容器、自适应全屏播放器与全局底部悬浮迷你音乐栏。",
        progress="building", metadata={"zone": "entry"},
    )
    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="art_player_ui", kind="artifact",
        title="界面原型：全屏播放页 + 迷你音乐栏",
        content="主播放器视觉布局与底部全局音频接管条设计稿。",
        progress="verified", metadata={"zone": "entry"},
        attachments=[Attachment(
            id="att_player_svg", type="image", title="player_ui_mockup.svg",
            uri="artifacts/player_ui_mockup.svg", mime_type="image/svg+xml", sha256=svg_sha,
        )],
    )
    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="art_mini_html", kind="artifact",
        title="可交互原型：悬浮播控栏 HTML",
        content="点击右侧预览可直接测试暂停/恢复与模拟切后台纯音频续播交互。",
        progress="verified", metadata={"zone": "entry"},
        attachments=[Attachment(
            id="att_mini_html", type="html", title="mini_player_preview.html",
            uri="artifacts/mini_player_preview.html", mime_type="text/html", sha256=html_sha,
            excerpt="Interactive HTML prototype for unified video/audio mini-player.",
        )],
    )
    _, r_a = ws.canvas.link_nodes_batch(
        actor_id, c_arch.id, expected_rev=r_a,
        links=[
            {
                "src_ref": "media_app_arch@HEAD:art_player_ui",
                "dst_ref": "media_app_arch@HEAD:m_ui_layer",
                "relation": "implements",
                "rationale": "主播放页与迷你音乐栏视觉界面稿",
            },
            {
                "src_ref": "media_app_arch@HEAD:art_mini_html",
                "dst_ref": "media_app_arch@HEAD:m_ui_layer",
                "relation": "implements",
                "rationale": "可点击交互验证的迷你播控栏原型",
            },
        ],
    )
    _, r_a = ws.canvas.commit_snapshot(
        actor_id, c_arch.id, expected_rev=r_a, commit_msg="M1 交互原型闭环"
    )

    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="m_cache_sync", kind="module",
        title="离线缓存与媒体源网关",
        content="支持 HLS 分片预加载、音频离线加密存储与播放进度云同步。",
        progress="planned", metadata={"zone": "external", "extension_point": "MediaSourcePlugin"},
    )
    _, r_a = ws.canvas.upsert_node(
        actor_id, c_arch.id, expected_rev=r_a, node_id="m_crosscut_spec", kind="decision",
        title="横切工程基座：埋点、错误码与灰度门禁",
        content="统一播放质量监控指标、错误码分级文案与 A/B 开关规范，保障渐进式上线稳定性。",
        progress="verified", metadata={"zone": "crosscutting"},
    )
    ws.canvas.link_nodes_batch(
        actor_id, c_arch.id, expected_rev=r_a,
        links=[
            {
                "src_ref": "media_app_arch@HEAD:cap_playback",
                "dst_ref": "media_app_arch@HEAD:m_cache_sync",
                "relation": "depends_on",
                "rationale": "播放内核从本地缓存/媒体源拉取 HLS 与音频流",
            },
            {
                "src_ref": "media_app_arch@HEAD:m_crosscut_spec",
                "dst_ref": "media_app_arch@HEAD:cap_playback",
                "relation": "qualifies",
                "rationale": "限定播放内核的埋点 Schema 与错误降级边界",
            },
        ],
    )


def seed_media_app_demo(
    ws: MemCanvasWorkspace,
    workspace_dir: Path,
    *,
    actor_id: str = "human",
) -> dict[str, str]:
    """Populate a multimodal engineering demo (Video + Music App) with UI, HTML, code & repos."""
    existing = {c.id for c in ws.store.list_canvases()}
    if "media_app_arch" in existing:
        return {"status": "already_seeded", "default_canvas_id": "media_app_arch"}

    svg_sha, html_sha, code_sha, code_excerpt = _write_demo_artifacts(workspace_dir)
    cap_eng = _seed_playback_engine(ws, actor_id, code_sha, code_excerpt)
    _seed_arch_canvas(ws, actor_id, cap_eng.id, svg_sha, html_sha)

    for vs in MEDIA_APP_LAYOUTS:
        ws.store.upsert_view_state(vs)

    return {"status": "seeded", "default_canvas_id": "media_app_arch"}
