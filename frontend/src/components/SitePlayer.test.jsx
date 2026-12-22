import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SitePlayer from "./SitePlayer.jsx";
import {
  getEpisodeProgress,
  saveEpisodeProgress,
} from "../lib/watchProgress.js";
import { readWatchHistory } from "../lib/watchHistory.js";

const { hlsInstances, MockHls } = vi.hoisted(() => {
  class MockHls {
    static isSupported = vi.fn(() => true);

    static Events = {
      ERROR: "hlsError",
      MANIFEST_PARSED: "hlsManifestParsed",
    };

    static ErrorTypes = {
      NETWORK_ERROR: "networkError",
      MEDIA_ERROR: "mediaError",
    };

    constructor(config) {
      this.config = config;
      this.handlers = new Map();
      this.attachMedia = vi.fn();
      this.loadSource = vi.fn();
      this.startLoad = vi.fn();
      this.recoverMediaError = vi.fn();
      this.destroy = vi.fn();
      hlsInstances.push(this);
    }

    on(event, handler) {
      this.handlers.set(event, handler);
    }

    emit(event, data) {
      this.handlers.get(event)?.(event, data);
    }
  }
  return { hlsInstances: [], MockHls };
});

vi.mock("hls.js/light", () => ({ default: MockHls }));

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  hlsInstances.length = 0;
  vi.restoreAllMocks();
  MockHls.isSupported.mockReset();
  MockHls.isSupported.mockReturnValue(true);
  delete document.documentElement.dataset.fullscreenTest;
});

function setVideoDuration(video, duration) {
  Object.defineProperty(video, "duration", {
    configurable: true,
    value: duration,
  });
}

describe("SitePlayer", () => {
  it("plays, pauses, seeks, and controls volume with the site's own controls", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Test Anime — 第01集"
        poster="https://img.test/poster.jpg"
      />,
    );
    const video = screen.getByTitle("Watch Test Anime — 第01集");
    const player = container.querySelector(".site-player");
    expect(video).toHaveAttribute("src", "https://cdn.test/video.mp4");
    expect(video).toHaveAttribute("poster", "https://img.test/poster.jpg");
    expect(video).not.toHaveAttribute("controls");
    expect(player).toHaveClass("site-player");
    expect(screen.getByText("Loading stream…")).toBeInTheDocument();

    const playSpy = vi.spyOn(video, "play").mockImplementation(() => {
      Object.defineProperty(video, "paused", {
        configurable: true,
        value: false,
      });
      fireEvent.play(video);
      return Promise.resolve();
    });
    const pauseSpy = vi.spyOn(video, "pause").mockImplementation(() => {
      Object.defineProperty(video, "paused", {
        configurable: true,
        value: true,
      });
      fireEvent.pause(video);
    });

    fireEvent.loadedData(video);
    expect(screen.queryByText("Loading stream…")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Play" }));
    expect(playSpy).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Pause" })).toBeInTheDocument();
    expect(player).toHaveClass("is-playing");

    await user.click(screen.getByRole("button", { name: "Pause" }));
    expect(pauseSpy).toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Play" })).toBeInTheDocument();

    setVideoDuration(video, 125);
    fireEvent.loadedMetadata(video);
    const seek = screen.getByRole("slider", { name: "Seek" });
    expect(seek).toBeEnabled();
    expect(seek).toHaveAttribute("max", "125");
    expect(container.querySelector(".site-player__time")).toHaveTextContent(
      "0:00 / 2:05",
    );

    fireEvent.change(seek, { target: { value: "65.5" } });
    expect(video.currentTime).toBe(65.5);
    fireEvent.timeUpdate(video);
    expect(seek.value).toBe("65.5");
    expect(container.querySelector(".site-player__time")).toHaveTextContent(
      "1:05 / 2:05",
    );

    await user.click(screen.getByRole("button", { name: "Mute" }));
    expect(video.muted).toBe(true);
    fireEvent.volumeChange(video);
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Unmute" }));
    expect(video.muted).toBe(false);
    fireEvent.volumeChange(video);

    const volume = screen.getByRole("slider", { name: "Volume" });
    fireEvent.change(volume, { target: { value: "0.35" } });
    expect(video.volume).toBeCloseTo(0.35);
    fireEvent.volumeChange(video);
    expect(volume.value).toBe("0.35");
  });

  it("seeks 10 seconds with the left and right arrows and clamps to the video bounds", async () => {
    const user = userEvent.setup();
    render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Arrow seek test"
      />,
    );
    const video = screen.getByTitle("Watch Arrow seek test");
    setVideoDuration(video, 25);
    fireEvent.loadedMetadata(video);
    fireEvent.loadedData(video);

    await user.keyboard("{ArrowRight}");
    expect(video.currentTime).toBe(10);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Skipped forward 10 seconds · 0:10",
    );

    screen.getByRole("slider", { name: "Seek" }).focus();
    await user.keyboard("{ArrowRight}{ArrowRight}");
    expect(video.currentTime).toBe(25);

    await user.keyboard("{ArrowLeft}");
    expect(video.currentTime).toBe(15);
    expect(screen.getByRole("status")).toHaveTextContent(
      "Skipped back 10 seconds · 0:15",
    );

    await user.keyboard("{ArrowLeft}{ArrowLeft}{ArrowLeft}");
    expect(video.currentTime).toBe(0);
  });

  it("changes volume by 10% with the up and down arrows and mutes at zero", async () => {
    const user = userEvent.setup();
    render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Arrow volume test"
      />,
    );
    const video = screen.getByTitle("Watch Arrow volume test");
    fireEvent.loadedData(video);

    await user.keyboard("{ArrowDown}");
    expect(video.volume).toBeCloseTo(0.9);
    expect(screen.getByRole("status")).toHaveTextContent("Volume 90%");

    await user.keyboard("{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}{ArrowDown}");
    expect(video.volume).toBe(0);
    expect(video.muted).toBe(true);
    expect(
      screen.getByRole("button", { name: "Unmute" }),
    ).toBeInTheDocument();

    await user.keyboard("{ArrowUp}");
    expect(video.volume).toBeCloseTo(0.1);
    expect(video.muted).toBe(false);
    expect(screen.getByRole("status")).toHaveTextContent("Volume 10%");

    await user.keyboard(
      "{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}{ArrowUp}",
    );
    expect(video.volume).toBe(1);
    expect(screen.getByRole("status")).toHaveTextContent("Volume 100%");
  });

  it("ignores arrow shortcuts while typing or when a modifier key is held", async () => {
    const user = userEvent.setup();
    render(
      <>
        <SitePlayer
          src="https://cdn.test/video.mp4"
          title="Arrow guard test"
        />
        <input aria-label="Note" />
      </>,
    );
    const video = screen.getByTitle("Watch Arrow guard test");
    setVideoDuration(video, 120);
    fireEvent.loadedMetadata(video);
    fireEvent.loadedData(video);

    await user.click(screen.getByRole("textbox", { name: "Note" }));
    await user.keyboard("{ArrowRight}{ArrowUp}");
    expect(video.currentTime).toBe(0);
    expect(video.volume).toBe(1);

    await user.keyboard("{Control>}{ArrowRight}{/Control}");
    await user.keyboard("{Alt>}{ArrowDown}{/Alt}");
    expect(video.currentTime).toBe(0);
    expect(video.volume).toBe(1);
  });

  it("offers a large center play action and fullscreen control", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SitePlayer src="https://cdn.test/video.mp4" title="Test Anime — 第02集" />,
    );
    const video = screen.getByTitle("Watch Test Anime — 第02集");
    const player = container.querySelector(".site-player");
    const playSpy = vi.spyOn(video, "play").mockResolvedValue(undefined);
    fireEvent.loadedData(video);

    await user.click(
      screen.getByRole("button", {
        name: "Play video: Test Anime — 第02集",
      }),
    );
    expect(playSpy).toHaveBeenCalled();

    const requestFullscreen = vi.fn().mockResolvedValue(undefined);
    player.requestFullscreen = requestFullscreen;
    await user.click(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    );
    expect(requestFullscreen).toHaveBeenCalledTimes(1);
  });

  it("falls back to in-page fullscreen with a notice when native fullscreen is blocked", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SitePlayer src="https://cdn.test/video.mp4" title="Blocked fullscreen" />,
    );
    const video = screen.getByTitle("Watch Blocked fullscreen");
    fireEvent.loadedData(video);
    const player = container.querySelector(".site-player");
    player.requestFullscreen = vi
      .fn()
      .mockRejectedValue(new Error("Fullscreen blocked by framing policy"));

    await user.click(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    );
    await waitFor(() =>
      expect(player).toHaveClass("is-pseudo-fullscreen"),
    );
    expect(
      screen.getByRole("button", { name: "Exit fullscreen" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Your browser blocked native fullscreen",
    );
    expect(document.body.style.overflow).toBe("hidden");

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(player).not.toHaveClass("is-pseudo-fullscreen"),
    );
    expect(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    ).toBeInTheDocument();
    expect(document.body.style.overflow).toBe("");
  });

  it("hides the video hover tooltip in fullscreen and restores it afterwards", async () => {
    const user = userEvent.setup();
    const { container } = render(
      <SitePlayer src="https://cdn.test/video.mp4" title="Tooltip Anime — 第01集" />,
    );
    const video = screen.getByTitle("Watch Tooltip Anime — 第01集");
    fireEvent.loadedData(video);
    const player = container.querySelector(".site-player");
    player.requestFullscreen = vi
      .fn()
      .mockRejectedValue(new Error("Fullscreen blocked by framing policy"));

    await user.click(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    );
    await waitFor(() =>
      expect(player).toHaveClass("is-pseudo-fullscreen"),
    );
    expect(video).not.toHaveAttribute("title");
    expect(video).toHaveAttribute(
      "aria-label",
      "Watch Tooltip Anime — 第01集",
    );

    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(player).not.toHaveClass("is-pseudo-fullscreen"),
    );
    expect(video).toHaveAttribute(
      "title",
      "Watch Tooltip Anime — 第01集",
    );
  });

  it("uses the native video fullscreen API directly on iPhone", async () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    );
    const user = userEvent.setup();
    const { container } = render(
      <SitePlayer src="https://cdn.test/video.mp4" title="iPhone fullscreen" />,
    );
    const video = screen.getByTitle("Watch iPhone fullscreen");
    fireEvent.loadedData(video);
    const player = container.querySelector(".site-player");
    const enterFullscreen = vi.fn(() => {
      Object.defineProperty(video, "webkitDisplayingFullscreen", {
        configurable: true,
        value: true,
      });
      fireEvent(video, new Event("webkitbeginfullscreen"));
    });
    Object.defineProperty(video, "webkitEnterFullscreen", {
      configurable: true,
      value: enterFullscreen,
    });

    await user.click(
      screen.getByRole("button", { name: "Enter fullscreen" }),
    );

    expect(enterFullscreen).toHaveBeenCalledTimes(1);
    expect(player).toHaveClass("is-fullscreen");
    expect(
      screen.getByRole("button", { name: "Exit fullscreen" }),
    ).toBeInTheDocument();
  });

  it("uses native HLS playback on iPhone instead of hls.js", () => {
    vi.spyOn(window.navigator, "userAgent", "get").mockReturnValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
    );
    vi.spyOn(HTMLMediaElement.prototype, "canPlayType").mockReturnValue(
      "maybe",
    );

    render(
      <SitePlayer
        src="https://cdn.test/master.m3u8?token=abc"
        title="iPhone HLS"
      />,
    );

    const video = screen.getByTitle("Watch iPhone HLS");
    expect(video).toHaveAttribute(
      "src",
      "https://cdn.test/master.m3u8?token=abc",
    );
    expect(hlsInstances).toHaveLength(0);
  });

  it("shows a media error with a retry action", async () => {
    const user = userEvent.setup();
    render(
      <SitePlayer src="https://cdn.test/broken.mp4" title="Broken stream" />,
    );
    const video = screen.getByTitle("Watch Broken stream");
    Object.defineProperty(video, "error", {
      configurable: true,
      value: { code: 2 },
    });
    fireEvent.error(video);

    expect(screen.getByRole("alert")).toHaveTextContent(
      "The video stream could not be loaded from its server.",
    );
    expect(
      screen.queryByRole("button", { name: "Play" }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      screen.getByText("Loading stream…"),
    ).toBeInTheDocument();
  });

  it("loads HLS streams through hls.js, recovers once, and exposes an error", async () => {
    expect(MockHls.isSupported()).toBe(true);
    const { unmount } = render(
      <SitePlayer
        src="https://cdn.test/master.m3u8?token=abc"
        title="HLS Anime — 第01集"
        autoPlay
      />,
    );
    const video = screen.getByTitle("Watch HLS Anime — 第01集");
    expect(video).not.toHaveAttribute("src");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    await waitFor(() => expect(hlsInstances).toHaveLength(1));
    const hls = hlsInstances[0];
    expect(hls.attachMedia).toHaveBeenCalledWith(video);
    expect(hls.loadSource).toHaveBeenCalledWith(
      "https://cdn.test/master.m3u8?token=abc",
    );

    const playSpy = vi.spyOn(video, "play").mockResolvedValue(undefined);
    act(() => hls.emit(MockHls.Events.MANIFEST_PARSED, {}));
    expect(playSpy).toHaveBeenCalled();

    act(() =>
      hls.emit(MockHls.Events.ERROR, {
        fatal: true,
        type: MockHls.ErrorTypes.MEDIA_ERROR,
      }),
    );
    expect(hls.recoverMediaError).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    act(() =>
      hls.emit(MockHls.Events.ERROR, {
        fatal: true,
        type: "otherError",
      }),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(
      "This video stream could not be loaded. Try again or choose another source.",
    );

    unmount();
    expect(hls.destroy).toHaveBeenCalledTimes(1);
  });

  it("retries an HLS source with a fresh hls.js instance", async () => {
    const user = userEvent.setup();
    render(
      <SitePlayer
        src="https://cdn.test/retry.m3u8"
        title="HLS retry"
      />,
    );
    await waitFor(() => expect(hlsInstances).toHaveLength(1));
    const first = hlsInstances[0];
    act(() =>
      first.emit(MockHls.Events.ERROR, {
        fatal: true,
        type: "otherError",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(first.destroy).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(hlsInstances).toHaveLength(2));
    expect(hlsInstances[1].loadSource).toHaveBeenCalledWith(
      "https://cdn.test/retry.m3u8",
    );
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("Loading stream…")).toBeInTheDocument();
  });

  it("saves the watched position and resumes when the episode is reopened", async () => {
    const user = userEvent.setup();
    const props = {
      src: "https://cdn.test/video.mp4",
      title: "Test Anime — 第03集",
      progressKey: "20260336:3",
    };
    const first = render(<SitePlayer {...props} />);
    const firstVideo = screen.getByTitle("Watch Test Anime — 第03集");
    setVideoDuration(firstVideo, 1440);
    fireEvent.loadedMetadata(firstVideo);
    firstVideo.currentTime = 125;
    fireEvent.timeUpdate(firstVideo);
    expect(getEpisodeProgress("20260336:3").position).toBe(125);
    first.unmount();

    render(<SitePlayer {...props} />);
    const video = screen.getByTitle("Watch Test Anime — 第03集");
    setVideoDuration(video, 1440);
    fireEvent.loadedMetadata(video);

    expect(video.currentTime).toBe(125);
    expect(screen.getByText("Resumed from 2:05")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Start over" }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Start over" }));
    expect(video.currentTime).toBe(0);
    expect(getEpisodeProgress("20260336:3")).toBeNull();
    expect(screen.queryByText("Resumed from 2:05")).not.toBeInTheDocument();
  });

  it("flushes the latest position on pause even inside the save throttle", () => {
    const { unmount } = render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Throttle test"
        progressKey="20260336:4"
      />,
    );
    const video = screen.getByTitle("Watch Throttle test");
    setVideoDuration(video, 600);
    fireEvent.loadedMetadata(video);

    video.currentTime = 20;
    fireEvent.timeUpdate(video);
    video.currentTime = 37;
    fireEvent.timeUpdate(video);
    expect(getEpisodeProgress("20260336:4").position).toBe(37);

    video.currentTime = 37.6;
    fireEvent.timeUpdate(video);
    expect(getEpisodeProgress("20260336:4").position).toBe(37);
    fireEvent.pause(video);
    expect(getEpisodeProgress("20260336:4").position).toBe(37.6);
    unmount();
  });

  it("clears the saved position when an episode ends", () => {
    saveEpisodeProgress("20260336:5", { position: 300, duration: 600 });
    render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Ending test"
        progressKey="20260336:5"
      />,
    );
    const video = screen.getByTitle("Watch Ending test");
    setVideoDuration(video, 600);
    fireEvent.loadedMetadata(video);
    expect(video.currentTime).toBe(300);

    video.currentTime = 600;
    fireEvent.ended(video);
    expect(getEpisodeProgress("20260336:5")).toBeNull();
    expect(screen.queryByText(/Resumed from/)).not.toBeInTheDocument();
  });

  it("does not restore or store progress without an episode key", () => {
    saveEpisodeProgress("20260336:6", { position: 100, duration: 600 });
    render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="Untracked video"
      />,
    );
    const video = screen.getByTitle("Watch Untracked video");
    setVideoDuration(video, 600);
    fireEvent.loadedMetadata(video);
    video.currentTime = 50;
    fireEvent.timeUpdate(video);
    expect(video.currentTime).toBe(50);
    expect(screen.queryByText(/Resumed from/)).not.toBeInTheDocument();
    expect(getEpisodeProgress("20260336:6").position).toBe(100);
  });

  it("records watch history when playback starts and keeps its progress", () => {
    const historyInfo = {
      animeId: "20260336",
      animeTitle: "龙珠超 比鲁斯",
      episode: 11,
      episodeLabel: "第11集",
      coverUrl: "https://img.test/cover.jpg",
      sourceId: 4,
      sourceName: "无尽",
      sourceBadge: "",
    };
    render(
      <SitePlayer
        src="https://cdn.test/video.mp4"
        title="History test"
        progressKey="20260336:11"
        historyInfo={historyInfo}
      />,
    );
    const video = screen.getByTitle("Watch History test");
    setVideoDuration(video, 600);
    fireEvent.loadedMetadata(video);
    expect(readWatchHistory()).toEqual([]);

    fireEvent.play(video);
    let history = readWatchHistory();
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      key: "20260336:11",
      animeId: "20260336",
      animeTitle: "龙珠超 比鲁斯",
      episode: 11,
      episodeLabel: "第11集",
      sourceId: 4,
      sourceName: "无尽",
      duration: 600,
    });

    video.currentTime = 120;
    fireEvent.timeUpdate(video);
    history = readWatchHistory();
    expect(history[0].position).toBe(120);

    video.currentTime = 600;
    fireEvent.ended(video);
    history = readWatchHistory();
    expect(history).toHaveLength(1);
    expect(history[0].position).toBe(600);
  });
});
