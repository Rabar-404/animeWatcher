import { useEffect, useRef, useState } from "react";
import {
  LoaderCircle,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Volume2,
  VolumeX,
} from "lucide-react";

function isHlsSource(src) {
  return /\.m3u8(?:$|[?#])/i.test(String(src || ""));
}

function formatTime(value) {
  const total = Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const paddedSeconds = String(seconds).padStart(2, "0");
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, "0")}:${paddedSeconds}`;
  }
  return `${minutes}:${paddedSeconds}`;
}

function mediaErrorMessage(video) {
  const code = video?.error?.code;
  if (code === 1) return "Playback was interrupted. Try again.";
  if (code === 2) return "The video stream could not be loaded from its server.";
  if (code === 3) return "The video could not be decoded. Try another source.";
  if (code === 4) return "This video format is not supported by your browser.";
  return "The video could not be played. Try again or choose another source.";
}

export default function SitePlayer({
  src,
  title = "Video player",
  poster,
  hls = null,
  autoPlay = false,
  className = "",
}) {
  const containerRef = useRef(null);
  const videoRef = useRef(null);
  const noticeTimerRef = useRef(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [bufferedEnd, setBufferedEnd] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [controlsVisible, setControlsVisible] = useState(true);
  const [controlsTick, setControlsTick] = useState(0);
  const [fullscreen, setFullscreen] = useState(false);
  const [pseudoFullscreen, setPseudoFullscreen] = useState(false);
  const [notice, setNotice] = useState("");
  const [retryNonce, setRetryNonce] = useState(0);

  const isHls = hls ?? isHlsSource(src);

  useEffect(() => {
    const video = videoRef.current;
    if (!video || !src) return undefined;
    let hls = null;
    let cancelled = false;
    let networkRecoveries = 0;
    let mediaRecoveries = 0;

    setError("");
    setLoading(true);
    setPlaying(false);
    setCurrentTime(0);
    setDuration(0);
    setBufferedEnd(0);

    const tryAutoPlay = () => {
      if (cancelled || !autoPlay) return;
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch(() => {});
      }
    };
    const loadWatchdog = window.setTimeout(() => {
      if (cancelled || video.readyState >= 1) return;
      setError(
        "This video stream is taking too long to load. Try again or choose another source.",
      );
      setLoading(false);
    }, 15000);

    if (isHls) {
      const setupHls = async () => {
        let Hls;
        try {
          const module = await import("hls.js/light");
          Hls = module.default;
        } catch {
          if (!cancelled) {
            setError("The HLS player could not be loaded. Try again.");
            setLoading(false);
          }
          return;
        }
        if (cancelled) return;
        if (Hls.isSupported()) {
          hls = new Hls({
            enableWorker: true,
            backBufferLength: 90,
          });
          hls.on(Hls.Events.ERROR, (_event, data) => {
            if (cancelled || !data?.fatal) return;
            if (
              data.type === Hls.ErrorTypes.NETWORK_ERROR &&
              networkRecoveries < 1
            ) {
              networkRecoveries += 1;
              hls.startLoad();
              return;
            }
            if (
              data.type === Hls.ErrorTypes.MEDIA_ERROR &&
              mediaRecoveries < 1
            ) {
              mediaRecoveries += 1;
              hls.recoverMediaError();
              return;
            }
            setError(
              "This video stream could not be loaded. Try again or choose another source.",
            );
            setLoading(false);
          });
          hls.on(Hls.Events.MANIFEST_PARSED, tryAutoPlay);
          hls.attachMedia(video);
          hls.loadSource(src);
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = src;
          video.load();
          if (autoPlay) {
            video.addEventListener("loadedmetadata", tryAutoPlay, { once: true });
          }
        } else {
          setError("HLS video is not supported by this browser.");
          setLoading(false);
        }
      };
      void setupHls();
    } else {
      video.load();
      if (autoPlay) {
        video.addEventListener("loadedmetadata", tryAutoPlay, { once: true });
      }
    }

    return () => {
      cancelled = true;
      window.clearTimeout(loadWatchdog);
      if (hls) {
        hls.destroy();
      } else {
        video.pause();
        if (isHls) video.removeAttribute("src");
      }
    };
  }, [src, isHls, autoPlay, retryNonce]);

  useEffect(() => {
    function updateFullscreen() {
      const root = containerRef.current;
      const video = videoRef.current;
      setFullscreen(
        Boolean(
          root &&
            (document.fullscreenElement === root ||
              document.webkitFullscreenElement === root ||
              video?.webkitDisplayingFullscreen),
        ),
      );
    }
    const video = videoRef.current;
    document.addEventListener("fullscreenchange", updateFullscreen);
    document.addEventListener("webkitfullscreenchange", updateFullscreen);
    video?.addEventListener("webkitbeginfullscreen", updateFullscreen);
    video?.addEventListener("webkitendfullscreen", updateFullscreen);
    return () => {
      document.removeEventListener("fullscreenchange", updateFullscreen);
      document.removeEventListener("webkitfullscreenchange", updateFullscreen);
      video?.removeEventListener("webkitbeginfullscreen", updateFullscreen);
      video?.removeEventListener("webkitendfullscreen", updateFullscreen);
    };
  }, []);

  useEffect(() => {
    if (!pseudoFullscreen) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function handleKeyDown(event) {
      if (event.key === "Escape") setPseudoFullscreen(false);
    }
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [pseudoFullscreen]);

  useEffect(
    () => () => {
      if (noticeTimerRef.current) {
        window.clearTimeout(noticeTimerRef.current);
      }
    },
    [],
  );

  useEffect(() => {
    if (!playing || error || loading) return undefined;
    const timer = window.setTimeout(() => setControlsVisible(false), 2800);
    return () => window.clearTimeout(timer);
  }, [playing, error, loading, controlsTick]);

  function wakeControls() {
    setControlsVisible(true);
    setControlsTick((tick) => tick + 1);
  }

  function showNotice(message) {
    setNotice(message);
    if (noticeTimerRef.current) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setNotice("");
      noticeTimerRef.current = null;
    }, 5200);
  }

  function syncBuffered(video) {
    if (!video || !video.buffered || video.buffered.length === 0) return;
    setBufferedEnd(video.buffered.end(video.buffered.length - 1));
  }

  function handleLoadedMetadata() {
    const video = videoRef.current;
    if (!video) return;
    setDuration(Number.isFinite(video.duration) ? video.duration : 0);
    syncBuffered(video);
  }

  function handleTimeUpdate() {
    const video = videoRef.current;
    if (!video) return;
    setCurrentTime(video.currentTime || 0);
    syncBuffered(video);
  }

  function handleProgress() {
    syncBuffered(videoRef.current);
  }

  function handlePlay() {
    setPlaying(true);
    setLoading(false);
    setError("");
    wakeControls();
  }

  function handlePause() {
    setPlaying(false);
    setControlsVisible(true);
    const video = videoRef.current;
    if (video && video.readyState >= 2) setLoading(false);
  }

  function handlePlaying() {
    setPlaying(true);
    setLoading(false);
  }

  function handleVolumeChange() {
    const video = videoRef.current;
    if (!video) return;
    setMuted(Boolean(video.muted));
    setVolume(Number.isFinite(video.volume) ? video.volume : 0);
  }

  function handleVideoError() {
    setError(mediaErrorMessage(videoRef.current));
    setLoading(false);
    setPlaying(false);
  }

  function handleWaiting() {
    const video = videoRef.current;
    if (video && !video.paused) setLoading(true);
  }

  function handleSeeked() {
    const video = videoRef.current;
    setLoading(Boolean(video && video.readyState < 2));
  }

  function togglePlayback() {
    const video = videoRef.current;
    if (!video || error) return;
    if (video.paused || video.ended) {
      const attempt = video.play();
      if (attempt && typeof attempt.catch === "function") {
        attempt.catch((playbackError) => {
          if (playbackError?.name === "AbortError") return;
          if (playbackError?.name === "NotAllowedError") {
            setError("Press play again to start the video.");
          } else {
            setError("Playback could not start. Try again or choose another source.");
          }
        });
      }
    } else {
      video.pause();
    }
    wakeControls();
  }

  function handleSeek(event) {
    const video = videoRef.current;
    const nextTime = Number(event.target.value);
    if (!video || !Number.isFinite(nextTime)) return;
    const safeDuration = Number.isFinite(video.duration) ? video.duration : 0;
    const clamped = Math.max(0, Math.min(nextTime, safeDuration || nextTime));
    video.currentTime = clamped;
    setCurrentTime(clamped);
    wakeControls();
  }

  function toggleMute() {
    const video = videoRef.current;
    if (!video) return;
    if (video.muted || video.volume === 0) {
      video.muted = false;
      if (video.volume === 0) video.volume = 0.6;
    } else {
      video.muted = true;
    }
    wakeControls();
  }

  function handleVolume(event) {
    const video = videoRef.current;
    if (!video) return;
    const nextVolume = Math.max(0, Math.min(1, Number(event.target.value)));
    video.volume = nextVolume;
    video.muted = nextVolume === 0;
    wakeControls();
  }

  function toggleFullscreen() {
    const root = containerRef.current;
    const video = videoRef.current;
    if (!root) return;
    if (pseudoFullscreen) {
      setPseudoFullscreen(false);
      wakeControls();
      return;
    }
    const fullscreenElement =
      document.fullscreenElement || document.webkitFullscreenElement;
    if (fullscreenElement) {
      const exit =
        document.exitFullscreen || document.webkitExitFullscreen;
      if (exit) {
        const result = exit.call(document);
        if (result && typeof result.catch === "function") result.catch(() => {});
      }
      wakeControls();
      return;
    }
    if (video?.webkitDisplayingFullscreen) {
      if (typeof video.webkitExitFullscreen === "function") {
        video.webkitExitFullscreen();
      }
      wakeControls();
      return;
    }

    const enterFallback = () => {
      if (
        !root.requestFullscreen &&
        !root.webkitRequestFullscreen &&
        video &&
        typeof video.webkitEnterFullscreen === "function"
      ) {
        video.webkitEnterFullscreen();
        return;
      }
      setPseudoFullscreen(true);
      setControlsVisible(true);
      showNotice(
        "Your browser blocked native fullscreen, so the player switched to an in-page fullscreen view. Press Esc to exit.",
      );
    };

    const request = root.requestFullscreen || root.webkitRequestFullscreen;
    if (!request) {
      enterFallback();
      wakeControls();
      return;
    }
    try {
      const result = request.call(root);
      if (result && typeof result.catch === "function") {
        result.catch(() => enterFallback());
      }
    } catch {
      enterFallback();
    }
    wakeControls();
  }

  function retry() {
    setRetryNonce((nonce) => nonce + 1);
  }

  const safeDuration = duration > 0 ? duration : 0;
  const displayedTime = Math.min(currentTime, safeDuration || currentTime);
  const playedPercent = safeDuration
    ? Math.min(100, Math.max(0, (displayedTime / safeDuration) * 100))
    : 0;
  const bufferedPercent = safeDuration
    ? Math.min(100, Math.max(playedPercent, (bufferedEnd / safeDuration) * 100))
    : 0;
  const showControls = controlsVisible || !playing || loading || Boolean(error);
  const showCenterPlay = !playing && !loading && !error;
  const mutedOrSilent = muted || volume === 0;
  const playerTitle = `Watch ${title}`;
  const fullscreenActive = fullscreen || pseudoFullscreen;

  return (
    <div
      ref={containerRef}
      className={`site-player${playing ? " is-playing" : ""}${showControls ? " controls-visible" : ""}${fullscreenActive ? " is-fullscreen" : ""}${pseudoFullscreen ? " is-pseudo-fullscreen" : ""}${className ? ` ${className}` : ""}`}
      onPointerMove={wakeControls}
      onPointerDown={wakeControls}
      onMouseMove={wakeControls}
    >
      <video
        ref={videoRef}
        className="site-player__video"
        src={isHls ? undefined : src}
        poster={poster || undefined}
        title={playerTitle}
        preload="metadata"
        playsInline
        autoPlay={autoPlay}
        onClick={togglePlayback}
        onDoubleClick={toggleFullscreen}
        onLoadedMetadata={handleLoadedMetadata}
        onDurationChange={handleLoadedMetadata}
        onLoadedData={() => setLoading(false)}
        onCanPlay={() => setLoading(false)}
        onTimeUpdate={handleTimeUpdate}
        onProgress={handleProgress}
        onPlay={handlePlay}
        onPause={handlePause}
        onPlaying={handlePlaying}
        onWaiting={handleWaiting}
        onSeeking={() => setLoading(true)}
        onSeeked={handleSeeked}
        onEnded={handlePause}
        onVolumeChange={handleVolumeChange}
        onError={handleVideoError}
      >
        Your browser cannot play this video.
      </video>

      <div className="site-player__shade" aria-hidden="true" />

      {notice && (
        <div className="site-player__notice" role="status">
          {notice}
        </div>
      )}

      {loading && !error && (
        <div className="site-player__status" role="status">
          <LoaderCircle className="spin-icon" size={28} aria-hidden="true" />
          <span>Loading stream…</span>
        </div>
      )}

      {error && (
        <div className="site-player__error" role="alert">
          <span className="site-player__error-mark" aria-hidden="true">
            !
          </span>
          <p>{error}</p>
          <button type="button" className="site-player__retry" onClick={retry}>
            <RefreshCw size={14} aria-hidden="true" />
            Try again
          </button>
        </div>
      )}

      {showCenterPlay && (
        <button
          type="button"
          className="site-player__center-play"
          aria-label={`Play video: ${title}`}
          onClick={togglePlayback}
        >
          <Play size={28} fill="currentColor" aria-hidden="true" />
        </button>
      )}

      {!error && (
        <div className="site-player__controls">
          <input
            type="range"
            className="site-player__seek"
            aria-label="Seek"
            min="0"
            max={safeDuration}
            step="0.01"
            value={displayedTime}
            disabled={safeDuration <= 0}
            style={{
              "--played": `${playedPercent}%`,
              "--buffered": `${bufferedPercent}%`,
            }}
            onChange={handleSeek}
          />
          <div className="site-player__control-row">
            <button
              type="button"
              className="site-player__icon-button site-player__play"
              aria-label={playing ? "Pause" : "Play"}
              onClick={togglePlayback}
            >
              {playing ? (
                <Pause size={19} fill="currentColor" aria-hidden="true" />
              ) : (
                <Play size={19} fill="currentColor" aria-hidden="true" />
              )}
            </button>
            <button
              type="button"
              className="site-player__icon-button"
              aria-label={mutedOrSilent ? "Unmute" : "Mute"}
              onClick={toggleMute}
            >
              {mutedOrSilent ? (
                <VolumeX size={19} aria-hidden="true" />
              ) : (
                <Volume2 size={19} aria-hidden="true" />
              )}
            </button>
            <input
              type="range"
              className="site-player__volume"
              aria-label="Volume"
              min="0"
              max="1"
              step="0.01"
              value={muted ? 0 : volume}
              style={{ "--volume": `${muted ? 0 : volume * 100}%` }}
              onChange={handleVolume}
            />
            <span className="site-player__time">
              {formatTime(displayedTime)}
              <span aria-hidden="true"> / </span>
              {formatTime(safeDuration)}
            </span>
            <span className="site-player__brand" aria-hidden="true">
              Anime Watcher
            </span>
            <button
              type="button"
              className="site-player__icon-button"
              aria-label={
                fullscreenActive ? "Exit fullscreen" : "Enter fullscreen"
              }
              onClick={toggleFullscreen}
            >
              {fullscreenActive ? (
                <Minimize size={18} aria-hidden="true" />
              ) : (
                <Maximize size={18} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
