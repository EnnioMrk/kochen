import { describe, expect, it } from "vitest";
import {
  RECORDING_MIME_TYPES,
  baseAudioType,
  formatRecordingClock,
  pickRecordingMime,
  recordingErrorMessage,
  recordingExtension,
  recordingFileName,
} from "./recording";

describe("pickRecordingMime", () => {
  it("takes the first supported recording type", () => {
    expect(pickRecordingMime((type) => type === "audio/mp4")).toBe("audio/mp4");
    expect(
      pickRecordingMime((type) => type.startsWith("audio/ogg")),
    ).toBe("audio/ogg;codecs=opus");
  });

  it("returns null when nothing is supported", () => {
    expect(pickRecordingMime(() => false)).toBeNull();
  });

  it("offers webm, mp4 and ogg formats the worker reads", () => {
    expect(RECORDING_MIME_TYPES).toContain("audio/webm;codecs=opus");
    expect(RECORDING_MIME_TYPES).toContain("audio/mp4");
    expect(RECORDING_MIME_TYPES).toContain("audio/ogg;codecs=opus");
  });
});

describe("baseAudioType", () => {
  it("drops codec parameters and normalizes case", () => {
    expect(baseAudioType("Audio/WebM;codecs=opus")).toBe("audio/webm");
    expect(baseAudioType(" audio/mp4 ")).toBe("audio/mp4");
  });
});

describe("recordingExtension", () => {
  it("names the file extension after the container", () => {
    expect(recordingExtension("audio/webm;codecs=opus")).toBe("webm");
    expect(recordingExtension("audio/mp4")).toBe("m4a");
    expect(recordingExtension("audio/ogg;codecs=opus")).toBe("ogg");
    expect(recordingExtension("audio/wav")).toBe("wav");
  });
});

describe("recordingFileName", () => {
  it("stamps the local time and the container extension", () => {
    const now = new Date(2026, 11, 17, 9, 5, 7);
    expect(recordingFileName("audio/webm;codecs=opus", now)).toBe(
      "sprachnotiz-20261217-090507.webm",
    );
    expect(recordingFileName("audio/mp4", now)).toBe("sprachnotiz-20261217-090507.m4a");
  });
});

describe("formatRecordingClock", () => {
  it("shows minutes and padded seconds", () => {
    expect(formatRecordingClock(0)).toBe("0:00");
    expect(formatRecordingClock(7000)).toBe("0:07");
    expect(formatRecordingClock(65_000)).toBe("1:05");
    expect(formatRecordingClock(-50)).toBe("0:00");
  });
});

describe("recordingErrorMessage", () => {
  it("names the cause of the microphone failure", () => {
    expect(recordingErrorMessage({ name: "NotAllowedError" })).toContain("abgelehnt");
    expect(recordingErrorMessage({ name: "NotFoundError" })).toContain("Kein Mikrofon");
    expect(recordingErrorMessage({ name: "NotReadableError" })).toContain("anderen App");
    expect(recordingErrorMessage(new Error("x"))).toContain("konnte nicht gestartet werden");
  });
});
