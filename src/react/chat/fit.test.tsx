import { ThemeProvider, createTheme } from "@mui/material/styles";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { HermesChat, type HermesChatProps } from "./HermesChat";

const base: HermesChatProps = {
  urls: { turn: "/t", approval: "/a", new: "/n", history: "/h", messages: "/m" },
  target: { board: "ops", task: "t1" },
  csrf: async () => "tok",
  history: { messages: [], cursor: null, hasMore: false },
  renderHtml: (html: string): ReactNode => <div data-html={html} />,
  participants: { user: { name: "Ada Lovelace" }, agent: { name: "Hermes", initials: "HE" } },
  mode: "inline",
};
let top = 100;
const ui = (p: Partial<HermesChatProps> = {}) => render(<ThemeProvider theme={createTheme()}><HermesChat {...base} {...p} /></ThemeProvider>);
const card = () => getComputedStyle(screen.getByTestId("hermes-chat")).maxHeight;

beforeEach(() => {
  top = 100;
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }));
  vi.stubGlobal("innerHeight", 900);
  const orig = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.dataset.testid === "hermes-chat" ? ({ top } as DOMRect) : orig.call(this);
  });
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("HermesChat fit", () => {
  test("fit={false}: no window listeners, never resizes on scroll/resize", async () => {
    const add = vi.spyOn(window, "addEventListener");
    ui({ fit: false });
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
    // MUI internals register their own debounced resize listener; only ours matter
    expect(add.mock.calls.filter(([t, fn]) => (t === "scroll" || t === "resize") && (fn as { name: string }).name !== "debounced")).toHaveLength(0);
    top = 10;
    fireEvent.scroll(window);
    fireEvent(window, new Event("resize"));
    await act(async () => { await new Promise((r) => setTimeout(r, 150)); });
    expect(card()).toBe("none");
  });

  test("maxHeight caps the card without fit", () => {
    ui({ fit: false, maxHeight: 300 });
    expect(card()).toBe("300px");
  });

  test("maxHeight is the smaller of fitted height and cap", async () => {
    ui({ maxHeight: 300 });
    await waitFor(() => expect(card()).toBe("300px"));
    cleanup();
    ui({ maxHeight: 5000 });
    await waitFor(() => expect(card()).toBe("776px"));
  });

  test("default: fitted height follows scroll", async () => {
    ui();
    await waitFor(() => expect(card()).toBe("776px"));
    top = 200;
    fireEvent.scroll(window);
    await waitFor(() => expect(card()).toBe("676px"));
  });
});
