import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TranscriptFeed, TranscriptMessage } from "../../core/transcript";
import { HermesTranscript } from "./HermesTranscript";

const participants = { user: { name: "Dispatcher" }, agent: { name: "Ada Lovelace" } };
const m: TranscriptMessage = { id: "a1", role: "assistant", text: "Done", html: "", seq: 1, source: "devx_lane", attempt: "lane:view:1", session: "view" };
const feed = (): TranscriptFeed => ({ page: vi.fn(async () => ({ messages: [m], cursor: null, hasMore: false })), follow: vi.fn(() => () => {}) });
let top = 100;
const ui = (p: Partial<React.ComponentProps<typeof HermesTranscript>> = {}) => render(<HermesTranscript feed={feed()} participants={participants} {...p} />);
const card = () => getComputedStyle(screen.getByTestId("hermes-transcript")).maxHeight;

beforeEach(() => {
  top = 100;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("innerHeight", 900);
  const orig = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "hermes-transcript" ? ({ top } as DOMRect) : orig.call(this);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("HermesTranscript fit", () => {
  it("fit={false}: no window listeners, never resizes on scroll/resize", async () => {
    const add = vi.spyOn(window, "addEventListener");
    ui({ fit: false });
    await screen.findByText("Done");
    expect(add.mock.calls.filter(([t]) => t === "scroll" || t === "resize")).toHaveLength(0);
    top = 10;
    fireEvent.scroll(window);
    fireEvent(window, new Event("resize"));
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(card()).toBe("none");
  });

  it("maxHeight caps the card, with and without fit", async () => {
    ui({ fit: false, maxHeight: 300 });
    await screen.findByText("Done");
    expect(card()).toBe("300px");
    cleanup();
    ui({ maxHeight: 300 });
    await waitFor(() => expect(card()).toBe("300px"));
    cleanup();
    ui({ maxHeight: 5000 });
    await waitFor(() => expect(card()).toBe("776px"));
  });

  it("default: fitted height follows scroll", async () => {
    ui();
    await waitFor(() => expect(card()).toBe("776px"));
    top = 200;
    fireEvent.scroll(window);
    await waitFor(() => expect(card()).toBe("676px"));
  });
});
