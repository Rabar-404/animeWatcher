import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import SitePlayer from "./SitePlayer.jsx";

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
});
