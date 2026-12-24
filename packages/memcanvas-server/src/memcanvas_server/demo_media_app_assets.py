"""Static SVG, HTML, TypeScript, and layout fixtures for the multimodal media app demo."""

from __future__ import annotations

from memcanvas.domain.models import NodeViewState

PLAYER_UI_SVG = """<svg xmlns="http://www.w3.org/2000/svg"
  viewBox="0 0 640 400" width="640" height="400">
  <rect width="640" height="400" rx="16" fill="#F8FAFC"/>
  <rect x="24" y="20" width="592" height="248" rx="14" fill="#0F172A"/>
  <circle cx="320" cy="134" r="32" fill="#FFFFFF" fill-opacity="0.16"/>
  <polygon points="312,120 338,134 312,148" fill="#FFFFFF"/>
  <rect x="44" y="232" width="552" height="6" rx="3" fill="#334155"/>
  <rect x="44" y="232" width="248" height="6" rx="3" fill="#2563EB"/>
  <circle cx="292" cy="235" r="7" fill="#FFFFFF"/>
  <text x="44" y="54" fill="#E2E8F0" font-family="system-ui,sans-serif"
    font-size="14" font-weight="600">Now Playing · 4K HDR Stream (HLS)</text>
  <rect x="520" y="38" width="76" height="24" rx="12" fill="#1E293B"/>
  <text x="536" y="54" fill="#93C5FD" font-family="system-ui,sans-serif"
    font-size="11" font-weight="600">PiP / BG</text>
  <rect x="24" y="286" width="592" height="90" rx="14" fill="#FFFFFF" stroke="#E2E8F0"/>
  <rect x="40" y="302" width="58" height="58" rx="10" fill="#EFF6FF" stroke="#BFDBFE"/>
  <text x="58" y="337" fill="#2563EB" font-family="system-ui,sans-serif" font-size="22">♫</text>
  <text x="114" y="324" fill="#0F172A" font-family="system-ui,sans-serif"
    font-size="15" font-weight="600">Unified Mini-Player · Seamless Audio Handoff</text>
  <text x="114" y="347" fill="#64748B" font-family="system-ui,sans-serif"
    font-size="12">MediaSessionController · Queue 12 tracks · AudioFocus Active</text>
  <rect x="514" y="314" width="84" height="34" rx="17" fill="#0F172A"/>
  <text x="536" y="336" fill="#FFFFFF" font-family="system-ui,sans-serif"
    font-size="12" font-weight="600">Pause</text>
</svg>
"""

MINI_PLAYER_HTML = """<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<style>
  body {
    margin: 0; font-family: -apple-system, BlinkMacSystemFont, sans-serif;
    background: #f8fafc; color: #0f172a; padding: 16px;
  }
  .card {
    background: #fff; border: 1px solid #e2e8f0; border-radius: 14px;
    padding: 14px; max-width: 420px; margin: 0 auto;
  }
  .badge {
    display: inline-block; font-size: 11px; padding: 2px 8px;
    border-radius: 999px; background: #eff6ff; color: #1d4ed8; font-weight: 600;
  }
  .title { font-size: 15px; font-weight: 600; margin: 8px 0 4px; }
  .sub { font-size: 12px; color: #64748b; margin-bottom: 12px; }
  .controls { display: flex; gap: 8px; align-items: center; }
  button {
    border: 1px solid #e2e8f0; background: #fff; border-radius: 8px;
    padding: 6px 12px; font-size: 12px; cursor: pointer;
  }
  button.primary { background: #0f172a; color: #fff; border-color: #0f172a; }
  .bar {
    height: 6px; background: #e2e8f0; border-radius: 999px;
    overflow: hidden; margin-top: 12px;
  }
  .fill { height: 100%; width: 42%; background: #2563eb; transition: width 0.25s; }
</style>
</head>
<body>
  <div class="card">
    <span class="badge" id="mode">VIDEO + AUDIO</span>
    <div class="title">全局悬浮迷你播控栏（交互原型）</div>
    <div class="sub" id="status">正在播放 · 支持切后台无缝转纯音频续播</div>
    <div class="controls">
      <button class="primary" id="toggle">暂停</button>
      <button id="bg">模拟切后台音频</button>
    </div>
    <div class="bar"><div class="fill" id="fill"></div></div>
  </div>
  <script>
    let playing = true, audioOnly = false;
    const toggle = document.getElementById('toggle');
    const bg = document.getElementById('bg');
    const mode = document.getElementById('mode');
    const status = document.getElementById('status');
    const fill = document.getElementById('fill');
    toggle.onclick = () => {
      playing = !playing;
      toggle.textContent = playing ? '暂停' : '继续播放';
      status.textContent = playing ? '正在播放 · AudioFocus 已持有' : '已暂停 · 释放解码缓冲区';
    };
    bg.onclick = () => {
      audioOnly = !audioOnly;
      mode.textContent = audioOnly ? 'BACKGROUND AUDIO ONLY' : 'VIDEO + AUDIO';
      fill.style.width = audioOnly ? '68%' : '42%';
      status.textContent = audioOnly
        ? '后台音频续播模式 · 视频 Surface 已卸载省电'
        : '前台音视频同步播放';
    };
  </script>
</body>
</html>
"""

PLAYBACK_CONTROLLER_TS = """export type MediaMode = "video" | "audio_only" | "pip";

export interface PlaybackState {
  trackId: string;
  mode: MediaMode;
  positionMs: number;
  isPlaying: boolean;
  audioFocusHeld: boolean;
}

export class UnifiedPlaybackController {
  private state: PlaybackState;

  constructor(trackId: string) {
    this.state = {
      trackId,
      mode: "video",
      positionMs: 0,
      isPlaying: false,
      audioFocusHeld: false,
    };
  }

  /** Switch seamlessly from foreground video to background audio without dropping playback. */
  enterBackgroundAudio(): PlaybackState {
    this.state = {
      ...this.state,
      mode: "audio_only",
      audioFocusHeld: true,
    };
    return this.state;
  }

  togglePlay(): PlaybackState {
    this.state = {
      ...this.state,
      isPlaying: !this.state.isPlaying,
      audioFocusHeld: !this.state.isPlaying,
    };
    return this.state;
  }
}
"""

MEDIA_APP_LAYOUTS: tuple[NodeViewState, ...] = (
    NodeViewState(canvas_id="media_app_arch", node_id="m_ui_layer", x=40, y=50),
    NodeViewState(canvas_id="media_app_arch", node_id="art_player_ui", x=40, y=240),
    NodeViewState(canvas_id="media_app_arch", node_id="art_mini_html", x=40, y=540),
    NodeViewState(canvas_id="media_app_arch", node_id="cap_playback", x=450, y=140),
    NodeViewState(canvas_id="media_app_arch", node_id="m_cache_sync", x=860, y=140),
    NodeViewState(canvas_id="media_app_arch", node_id="m_crosscut_spec", x=450, y=560),
    NodeViewState(canvas_id="media_playback_engine", node_id="n_ref_media3", x=20, y=30),
    NodeViewState(canvas_id="media_playback_engine", node_id="n_ref_just_audio", x=360, y=30),
    NodeViewState(canvas_id="media_playback_engine", node_id="n_ev_ios_bg", x=700, y=30),
    NodeViewState(canvas_id="media_playback_engine", node_id="n_dec_unified_fsm", x=260, y=250),
    NodeViewState(canvas_id="media_playback_engine", node_id="n_code_controller", x=260, y=460),
)
