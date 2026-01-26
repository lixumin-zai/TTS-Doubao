import { useEffect, useMemo, useRef, useState } from 'react';
import { Download, Pause, Play, RotateCcw, Settings, Type, Volume2, Mic } from 'lucide-react';
import { VOICES } from './voices';
import './index.css';

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const getTtsWsUrl = () => {
  const envUrl = import.meta.env?.VITE_TTS_WS_URL;
  if (envUrl) return envUrl;
  const isHttps = window.location.protocol === 'https:';
  const wsProtocol = isHttps ? 'wss' : 'ws';
  return `${wsProtocol}://${window.location.hostname}:9000/ws/tts`;
};

function Waveform({ peaks, duration, currentTime, disabled, onSeek }) {
  const canvasRef = useRef(null);
  const wrapRef = useRef(null);
  const pointerDownRef = useRef(false);
  const [size, setSize] = useState({ width: 0, height: 96 });

  useEffect(() => {
    if (!wrapRef.current) return;
    const el = wrapRef.current;
    const ro = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const nextWidth = Math.max(1, Math.floor(entry.contentRect.width));
      setSize((prev) => (prev.width === nextWidth ? prev : { ...prev, width: nextWidth }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.max(1, Math.floor(window.devicePixelRatio || 1));
    const width = Math.max(1, size.width);
    const height = Math.max(1, size.height);
    canvas.width = width * dpr;
    canvas.height = height * dpr;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const bg = '#0b1220';
    const base = '#334155';
    const accent = '#6366f1';
    const playhead = '#e2e8f0';
    const grid = '#1f2937';

    ctx.clearRect(0, 0, width, height);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, width, height);

    ctx.strokeStyle = grid;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, height / 2);
    ctx.lineTo(width, height / 2);
    ctx.stroke();

    if (!peaks?.length) return;

    const progress = duration > 0 ? clamp(currentTime / duration, 0, 1) : 0;
    const progressX = Math.floor(progress * width);
    const barGap = 2;
    const barWidth = 2;
    const step = barWidth + barGap;
    const centerY = height / 2;
    const maxAmp = height * 0.42;

    const drawBars = (color, maxX) => {
      ctx.fillStyle = color;
      const bars = Math.floor(width / step);
      for (let i = 0; i < bars; i += 1) {
        const x = i * step;
        if (x > maxX) break;
        const idx = Math.min(peaks.length - 1, Math.floor((i / Math.max(1, bars - 1)) * (peaks.length - 1)));
        const amp = Math.max(0.06, peaks[idx] || 0) * maxAmp;
        const y = centerY - amp;
        const h = amp * 2;
        ctx.fillRect(x, y, barWidth, h);
      }
    };

    drawBars(base, width);
    drawBars(accent, progressX);

    ctx.strokeStyle = playhead;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(progressX + 0.5, 10);
    ctx.lineTo(progressX + 0.5, height - 10);
    ctx.stroke();
  }, [currentTime, duration, peaks, size.height, size.width]);

  const seekFromPointerEvent = (e) => {
    if (disabled) return;
    if (!wrapRef.current || !duration) return;
    const rect = wrapRef.current.getBoundingClientRect();
    const x = clamp(e.clientX - rect.left, 0, rect.width);
    const time = (x / rect.width) * duration;
    onSeek(time);
  };

  return (
    <div
      ref={wrapRef}
      className={`relative rounded-xl border ${disabled ? 'border-slate-800 bg-slate-900/30' : 'border-slate-800 bg-slate-950/40'} overflow-hidden`}
      onPointerDown={(e) => {
        if (disabled) return;
        pointerDownRef.current = true;
        e.currentTarget.setPointerCapture?.(e.pointerId);
        seekFromPointerEvent(e);
      }}
      onPointerMove={(e) => {
        if (!pointerDownRef.current) return;
        seekFromPointerEvent(e);
      }}
      onPointerUp={() => {
        pointerDownRef.current = false;
      }}
      onPointerCancel={() => {
        pointerDownRef.current = false;
      }}
      role="slider"
      aria-label="播放进度"
      aria-valuemin={0}
      aria-valuemax={duration || 0}
      aria-valuenow={currentTime || 0}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (disabled) return;
        if (!duration) return;
        if (e.key === 'ArrowLeft') onSeek(clamp(currentTime - 2, 0, duration));
        if (e.key === 'ArrowRight') onSeek(clamp(currentTime + 2, 0, duration));
      }}
    >
      <canvas ref={canvasRef} className={disabled ? 'opacity-60' : 'opacity-100'} />
      {!peaks?.length ? (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-slate-500">
          波形加载中…
        </div>
      ) : null}
      {!disabled ? (
        <div className="pointer-events-none absolute inset-0 ring-1 ring-inset ring-white/5" />
      ) : null}
    </div>
  );
}

function App() {
  const [text, setText] = useState(`你好，豆包`);
  const [speed, setSpeed] = useState(20);
  const [pitch, setPitch] = useState(0);
  const [speaker, setSpeaker] = useState('zh_female_wenroutaozi_v2_mars_bigtts');

  const [audioUrl, setAudioUrl] = useState(null);
  const [peaks, setPeaks] = useState([]);
  const [isLoading, setIsLoading] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [segments, setSegments] = useState([]);

  const audioRef = useRef(null);
  const wsRef = useRef(null);
  const chunksRef = useRef([]);
  const lastObjectUrlRef = useRef(null);
  const requestIdRef = useRef(0);

  const playbackRateOptions = useMemo(() => [0.5, 0.75, 1, 1.25, 1.5, 2], []);

  useEffect(() => {
    return () => {
      if (wsRef.current) wsRef.current.close();
      if (lastObjectUrlRef.current) URL.revokeObjectURL(lastObjectUrlRef.current);
    };
  }, []);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate, audioUrl]);

  useEffect(() => {
    if (!audioUrl) return;
    setPeaks([]);
    const controller = new AbortController();
    const run = async () => {
      const res = await fetch(audioUrl, { signal: controller.signal });
      const arrayBuffer = await res.arrayBuffer();
      const AudioContextImpl = window.AudioContext;
      if (!AudioContextImpl) return;
      const audioCtx = new AudioContextImpl();
      try {
        const buffer = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
        const channel = buffer.getChannelData(0);
        const samples = 1200;
        const blockSize = Math.max(1, Math.floor(channel.length / samples));
        const nextPeaks = new Array(samples).fill(0).map((_, i) => {
          const start = i * blockSize;
          const end = i === samples - 1 ? channel.length : (i + 1) * blockSize;
          let max = 0;
          for (let j = start; j < end; j += 1) {
            const v = Math.abs(channel[j]);
            if (v > max) max = v;
          }
          return max;
        });
        const maxPeak = Math.max(...nextPeaks, 1e-6);
        setPeaks(nextPeaks.map((p) => p / maxPeak));
      } finally {
        await audioCtx.close().catch(() => {});
      }
    };
    run().catch(() => {});
    return () => controller.abort();
  }, [audioUrl]);

  const formatTime = (timeSec) => {
    const safe = Number.isFinite(timeSec) ? timeSec : 0;
    const mins = Math.floor(safe / 60);
    const secs = Math.floor(safe % 60);
    return `${mins}:${secs.toString().padStart(2, '0')}`;
  };

  const seekTo = (timeSec) => {
    if (!audioRef.current) return;
    const next = clamp(timeSec, 0, Number.isFinite(duration) ? duration : 0);
    audioRef.current.currentTime = next;
    setCurrentTime(next);
  };

  const togglePlay = async () => {
    if (!audioRef.current) return;
    try {
      if (audioRef.current.paused) {
        await audioRef.current.play();
      } else {
        audioRef.current.pause();
      }
    } catch {
      setIsPlaying(false);
    }
  };

  const handleGenerate = () => {
    if (isLoading) return;
    const nextRequestId = requestIdRef.current + 1;
    requestIdRef.current = nextRequestId;

    setIsLoading(true);
    setSegments([]);
    setPeaks([]);
    setIsPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    chunksRef.current = [];

    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
    }

    if (lastObjectUrlRef.current) {
      URL.revokeObjectURL(lastObjectUrlRef.current);
      lastObjectUrlRef.current = null;
    }
    setAudioUrl(null);

    if (wsRef.current) wsRef.current.close();
    const ws = new WebSocket(getTtsWsUrl());
    ws.binaryType = 'arraybuffer';
    wsRef.current = ws;

    const sentAt = Date.now();
    let finished = false;

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          text,
          speed,
          pitch,
          speaker,
        }),
      );
    };

    ws.onmessage = (event) => {
      if (requestIdRef.current !== nextRequestId) return;

      if (typeof event.data === 'string') {
        try {
          const data = JSON.parse(event.data);
          if (data?.event === 'sentence_start') {
            const readableText = data?.sentence_start_result?.readable_text;
            if (readableText) {
              const provided = typeof data?.audio_time === 'number' ? data.audio_time : null;
              const arrivalTime = (Date.now() - sentAt) / 1000;
              setSegments((prev) => [...prev, { text: readableText, startTime: provided ?? arrivalTime }]);
            }
          }
          if (data?.event === 'finish') {
            finished = true;
            const blob = new Blob(chunksRef.current, { type: 'audio/aac' });
            const url = URL.createObjectURL(blob);
            lastObjectUrlRef.current = url;
            setAudioUrl(url);
            setIsLoading(false);
            ws.close();
          }
        } catch {
          setIsLoading(false);
          ws.close();
        }
        return;
      }

      chunksRef.current.push(event.data);
    };

    ws.onerror = () => {
      if (requestIdRef.current !== nextRequestId) return;
      setIsLoading(false);
    };

    ws.onclose = () => {
      if (requestIdRef.current !== nextRequestId) return;
      if (!finished) setIsLoading(false);
    };
  };

  const handleSegmentClick = async (timeSec) => {
    seekTo(timeSec);
    if (!audioRef.current) return;
    try {
      await audioRef.current.play();
    } catch {
      setIsPlaying(false);
    }
  };

  const canPlay = Boolean(audioUrl);

  return (
    <div className="min-h-screen bg-[radial-gradient(80%_40%_at_50%_0%,rgba(99,102,241,0.22),rgba(2,6,23,0))]">
      <div className="mx-auto flex h-screen max-w-7xl flex-col px-4 py-6 lg:px-6">
        <div className="flex items-start justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/30 px-4 py-3 backdrop-blur">
          <div className="min-w-0">
            <div className="text-sm font-medium text-slate-200">TTS 工作台</div>
            <div className="text-xs text-slate-500">文本输入 + 语速/音高 + 波形拖拽进度 + 倍速播放</div>
          </div>
          <div className="flex shrink-0 items-center gap-2 text-xs text-slate-400">
            <div className={`h-2 w-2 rounded-full ${isLoading ? 'bg-indigo-400' : 'bg-slate-600'}`} />
            <span>{isLoading ? '合成中' : '就绪'}</span>
          </div>
        </div>

        <div className="mt-5 grid flex-1 gap-5 overflow-hidden lg:grid-cols-2">
          <div className="flex min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-950/30 p-5 shadow-[0_0_0_1px_rgba(255,255,255,0.02)] backdrop-blur">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Settings size={18} className="text-indigo-400" />
              <span>文本与参数</span>
            </div>

            <div className="mt-4 flex min-h-0 flex-1 flex-col gap-4">
              <div className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                <div className="flex items-center gap-2 text-xs font-medium text-slate-300">
                  <Mic size={14} className="text-indigo-400" />
                  <span>选择音色</span>
                </div>
                <select
                  value={speaker}
                  onChange={(e) => setSpeaker(e.target.value)}
                  className="w-full rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-sm text-slate-200 outline-none transition-colors hover:border-slate-700 focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20"
                >
                  {VOICES.map((group) => (
                    <optgroup key={group.category} label={group.category}>
                      {group.items.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.name}
                        </option>
                      ))}
                    </optgroup>
                  ))}
                </select>
              </div>

              <textarea
                className="custom-scrollbar min-h-0 flex-1 resize-none rounded-xl border border-slate-800 bg-slate-950/40 p-4 text-sm leading-relaxed text-slate-100 outline-none ring-0 placeholder:text-slate-600 focus:border-indigo-500/60 focus:ring-2 focus:ring-indigo-500/20"
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="输入要合成的文本…"
              />

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs font-medium text-slate-300">语速</div>
                    <input
                      className="w-20 rounded-lg border border-slate-800 bg-slate-950/40 px-2 py-1 text-right text-xs text-slate-200 outline-none focus:border-indigo-500/60"
                      type="number"
                      min={-100}
                      max={100}
                      value={speed}
                      onChange={(e) => setSpeed(clamp(Number(e.target.value || 0), -100, 100))}
                    />
                  </div>
                  <input
                    className="range-slider mt-2"
                    type="range"
                    min="-100"
                    max="100"
                    value={speed}
                    onChange={(e) => setSpeed(Number(e.target.value))}
                    aria-label="语速"
                  />
                  <div className="mt-1 text-[11px] text-slate-500">-100 慢 · 0 标准 · 100 快</div>
                </div>

                <div className="rounded-xl border border-slate-800 bg-slate-950/40 p-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="text-xs font-medium text-slate-300">音高</div>
                    <input
                      className="w-20 rounded-lg border border-slate-800 bg-slate-950/40 px-2 py-1 text-right text-xs text-slate-200 outline-none focus:border-indigo-500/60"
                      type="number"
                      min={-12}
                      max={12}
                      value={pitch}
                      onChange={(e) => setPitch(clamp(Number(e.target.value || 0), -12, 12))}
                    />
                  </div>
                  <input
                    className="range-slider mt-2"
                    type="range"
                    min="-12"
                    max="12"
                    value={pitch}
                    onChange={(e) => setPitch(Number(e.target.value))}
                    aria-label="音高"
                  />
                  <div className="mt-1 text-[11px] text-slate-500">-12 低 · 0 标准 · 12 高</div>
                </div>
              </div>

              <button
                onClick={handleGenerate}
                disabled={isLoading || !text.trim()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-indigo-600 px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
              >
                {isLoading ? <RotateCcw className="animate-spin" size={18} /> : null}
                <span>{isLoading ? '正在合成…' : '生成语音'}</span>
              </button>
            </div>
          </div>

          <div className="flex min-h-0 flex-col rounded-2xl border border-slate-800 bg-slate-950/30 p-5 shadow-[0_0_0_1px_rgba(255,255,255,0.02)] backdrop-blur">
            <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
              <Volume2 size={18} className="text-indigo-400" />
              <span>播放与进度</span>
            </div>

            <div className="mt-4 flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/40 px-3 py-2">
                <button
                  onClick={togglePlay}
                  disabled={!canPlay}
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-indigo-600 text-white transition-colors hover:bg-indigo-500 disabled:cursor-not-allowed disabled:bg-slate-800 disabled:text-slate-500"
                  aria-label={isPlaying ? '暂停' : '播放'}
                >
                  {isPlaying ? <Pause size={18} fill="currentColor" /> : <Play size={18} fill="currentColor" className="ml-0.5" />}
                </button>

                <div className="min-w-0 text-xs text-slate-400">
                  <span className="font-mono">{formatTime(currentTime)}</span>
                  <span className="px-1 text-slate-700">/</span>
                  <span className="font-mono">{formatTime(duration)}</span>
                </div>

                <div className="flex items-center gap-2">
                  <select
                    value={playbackRate}
                    onChange={(e) => setPlaybackRate(Number(e.target.value))}
                    className="h-9 rounded-lg border border-slate-800 bg-slate-950/40 px-2 text-xs text-slate-200 outline-none focus:border-indigo-500/60"
                    aria-label="倍速"
                    disabled={!canPlay}
                  >
                    {playbackRateOptions.map((v) => (
                      <option key={v} value={v}>
                        {v}x
                      </option>
                    ))}
                  </select>

                  {audioUrl ? (
                    <a
                      href={audioUrl}
                      download="tts.aac"
                      className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/40 px-3 text-xs font-medium text-slate-200 transition-colors hover:border-slate-700 hover:bg-slate-950/60"
                    >
                      <Download size={16} className="text-slate-300" />
                      下载
                    </a>
                  ) : (
                    <div className="inline-flex h-9 items-center rounded-lg border border-slate-800 bg-slate-950/20 px-3 text-xs text-slate-500">
                      未生成
                    </div>
                  )}
                </div>
              </div>

              <Waveform
                peaks={peaks}
                duration={duration}
                currentTime={currentTime}
                disabled={!canPlay || !duration}
                onSeek={seekTo}
              />

              <input
                className="range-slider"
                type="range"
                min="0"
                max={duration || 0}
                value={Math.min(currentTime, duration || 0)}
                onChange={(e) => seekTo(Number(e.target.value))}
                disabled={!canPlay || !duration}
                aria-label="播放进度条"
              />
            </div>

            <div className="mt-4 flex min-h-0 flex-1 flex-col rounded-2xl border border-slate-800 bg-slate-950/40 overflow-hidden">
              <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
                <div className="text-xs font-semibold text-slate-200">分句（可点击跳转）</div>
                <div className="text-[11px] text-slate-500">{segments.length ? `${segments.length} 段` : '暂无'}</div>
              </div>
              <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-4 text-sm leading-7">
                {segments.length ? (
                  <div className="flex flex-wrap gap-2">
                    {segments.map((seg, idx) => {
                      const nextSeg = segments[idx + 1];
                      const active = currentTime >= seg.startTime && (!nextSeg || currentTime < nextSeg.startTime);
                      return (
                        <button
                          key={`${idx}-${seg.startTime}`}
                          type="button"
                          onClick={() => handleSegmentClick(seg.startTime)}
                          className={`rounded-lg border px-3 py-2 text-left text-sm transition-colors ${
                            active
                              ? 'border-indigo-500/40 bg-indigo-500/15 text-slate-50'
                              : 'border-slate-800 bg-slate-950/20 text-slate-200 hover:border-slate-700 hover:bg-slate-950/40'
                          }`}
                        >
                          {seg.text}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <div className="flex h-full flex-col items-center justify-center gap-2 text-slate-500">
                    <Type size={38} className="opacity-20" />
                    <div className="text-sm">生成后会显示分句，并支持跳转</div>
                  </div>
                )}
              </div>
            </div>

            <audio
              ref={audioRef}
              src={audioUrl || undefined}
              onLoadedMetadata={() => setDuration(audioRef.current?.duration || 0)}
              onTimeUpdate={() => setCurrentTime(audioRef.current?.currentTime || 0)}
              onPlay={() => setIsPlaying(true)}
              onPause={() => setIsPlaying(false)}
              onEnded={() => setIsPlaying(false)}
              className="hidden"
            />
          </div>
        </div>
      </div>
    </div>
  );
}

export default App;
