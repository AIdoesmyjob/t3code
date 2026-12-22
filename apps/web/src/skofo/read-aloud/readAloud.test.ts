import { describe, expect, it, vi } from "vite-plus/test";
import { runEnvironmentSpeech } from "~/speech/runEnvironmentSpeech";
import { readAloudController } from "./readAloud";

vi.mock("~/speech/runEnvironmentSpeech", () => ({ runEnvironmentSpeech: vi.fn() }));

describe("readAloudController", () => {
  it("primes one element and retries a blocked retained clip directly from the click", async () => {
    const play = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new DOMException("Autoplay blocked", "NotAllowedError"))
      .mockResolvedValueOnce(undefined);
    const audio = {
      play,
      pause: vi.fn(),
      src: "",
      onended: null as (() => void) | null,
    };
    const createAudio = vi.fn(function () {
      return audio;
    });
    vi.stubGlobal("Audio", createAudio);
    vi.mocked(runEnvironmentSpeech).mockResolvedValue({
      audioBase64: "AA==",
      mimeType: "audio/mp3",
    });
    try {
      readAloudController.primePlayback();
      expect(play).toHaveBeenCalledTimes(1);
      expect(audio.src).toMatch(/^data:audio\/wav/);
      const playing = vi.fn();
      expect(
        await readAloudController.speak({
          prepared: { environmentId: "local" } as never,
          text: "Ready for instructions.",
          messageId: "reply",
          onPlaying: playing,
        }),
      ).toBe("error");
      expect(playing).not.toHaveBeenCalled();
      expect(readAloudController.getSnapshot().recovery).toBe("play");

      const reply = readAloudController.retry();
      expect(play).toHaveBeenCalledTimes(3);
      await Promise.resolve();
      expect(playing).toHaveBeenCalledTimes(1);
      audio.onended?.();
      expect(await reply).toBe("completed");
      expect(createAudio).toHaveBeenCalledTimes(1);
      expect(runEnvironmentSpeech).toHaveBeenCalledTimes(1);
    } finally {
      readAloudController.stop();
      vi.unstubAllGlobals();
    }
  });
});
