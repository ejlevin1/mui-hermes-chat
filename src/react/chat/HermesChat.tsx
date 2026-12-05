/**
 * `<HermesChat />`: one card (toolbar → notes → message list → composer) on `@mui/x-chat`, fed by `hermesChatAdapter`.
 * Final replies render through the consumer's `renderHtml`; history pages in when the list is scrolled to the top.
 */
import AddCommentOutlined from "@mui/icons-material/AddCommentOutlined";
import Alert from "@mui/material/Alert";
import Box from "@mui/material/Box";
import Button from "@mui/material/Button";
import Dialog from "@mui/material/Dialog";
import DialogActions from "@mui/material/DialogActions";
import DialogContent from "@mui/material/DialogContent";
import DialogContentText from "@mui/material/DialogContentText";
import DialogTitle from "@mui/material/DialogTitle";
import IconButton from "@mui/material/IconButton";
import Link from "@mui/material/Link";
import Paper from "@mui/material/Paper";
import Tooltip from "@mui/material/Tooltip";
import Typography from "@mui/material/Typography";
import useMediaQuery from "@mui/material/useMediaQuery";
import { useTheme, type Theme } from "@mui/material/styles";
import { visuallyHidden } from "@mui/utils";
import { ChatBox } from "@mui/x-chat";
import { useChat, useMessageContext } from "@mui/x-chat/headless";
import { createContext, forwardRef, useContext, useLayoutEffect, useMemo, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { AGENT_AUTHOR_ID, USER_AUTHOR_ID, hermesChatAdapter, toChatMessages, type StreamLostCode } from "../../adapter/adapter";
import { sendApproval, startOver } from "../../core/transport";
import type { ChatUrls, CsrfSource, HermesMessage, HermesToolCall, Participant, SessionInfo, Target } from "../../core/types";
import { ParticipantAvatar } from "../avatar/ParticipantAvatar";
import { composerSlots } from "../composer/slots";
import { SessionInfoButton } from "../info/SessionInfo";
import { ToolDetailDrawer } from "../tools/ToolDetailDrawer";
import { defaultChatLabels, type ChatLabels } from "./labels";
import { hermesPartRenderers } from "./parts";
import { useFitHeight } from "./useFitHeight";

export interface HermesChatProps {
  urls: ChatUrls;
  target: Target;
  csrf: CsrfSource;
  /** Newest history page from the read model; older pages load through `urls.messages`. */
  history: { messages: HermesMessage[]; cursor: string | null; hasMore: boolean };
  /** Renders server-sanitised reply html (the package never injects html itself). */
  renderHtml: (html: string) => ReactNode;
  participants: { user: Participant; agent: Participant };
  /** Enables the Info button. */
  session?: SessionInfo;
  labels?: Partial<ChatLabels>;
  maxMessage?: number;
  /** Server notice, e.g. "The earlier messages could not be loaded just now." */
  notice?: string;
  linkedNote?: string;
  /** The subject changed under the user: show the note. */
  changed?: boolean;
  /** Earlier conversations: a link to `earlierHref` in the toolbar. */
  hasEarlier?: boolean;
  earlierHref?: string;
  /** Called after every finished turn and after New chat. */
  onTurnEnd?: () => void;
  /** `inline` is the card in place; `sheet` a full-screen dialog behind a button; `auto` = sheet on phones. */
  mode?: "inline" | "sheet" | "auto";
  /** `false` = no viewport sizing (no window listeners); an object tunes the fit. */
  fit?: false | { minHeight?: number; bottomGap?: number };
  /** Fixed cap in px for the card; the message list scrolls inside it. */
  maxHeight?: number;
  toolbarActions?: ReactNode;
  /** Called once when a turn's stream is lost (`network`) or detached by the relay (`detached`); the run may continue server-side. */
  onStreamLost?: (info: { code: StreamLostCode }) => void;
  /** When it changes after mount, the conversation re-initialises from the current `history` (scrolled to the newest message). */
  resetKey?: string | number;
  /** Minimum gap on the side opposite a bubble's avatar (CSS length or px). Default: the avatar column (avatar + gutter). */
  bubbleOppositeGap?: number | string;
  /** Agent messages: `plain` (default) = text on the page background, no bubble; `filled` = the grey bubble. User messages are always filled. */
  agentBubble?: "plain" | "filled";
}

type PanelProps = HermesChatProps & { fitHeight: boolean };

const CONVERSATION = "hermes";

/** Small avatar column (= ParticipantAvatar sm: `spacing(dim * 2)`, dim 2) and the gutter between avatar and bubble. */
const AVATAR_SPACING = 4;
const GUTTER_SPACING = 1;
/** Default `bubbleOppositeGap`: avatar + gutter. */
export const AVATAR_COLUMN = (theme: Theme) => theme.spacing(AVATAR_SPACING + GUTTER_SPACING);

/** x-chat message slot styling: content-sized bubbles, capped at thread − own column − opposite column. */
export function bubbleSlotProps(theme: Theme, oppositeGap?: number | string, agentBubble: "plain" | "filled" = "plain") {
  const gap = oppositeGap === undefined ? AVATAR_COLUMN(theme) : typeof oppositeGap === "number" ? `${oppositeGap}px` : oppositeGap;
  return {
    messageRoot: {
      sx: {
        // fixed avatar track: grouped (follow-up) messages keep an empty cell of the same width (x-chat sizes it by this var)
        "&&": { "--MuiChatMessage-avatarSize": theme.spacing(AVATAR_SPACING), gridTemplateColumns: `${theme.spacing(AVATAR_SPACING)} minmax(0, 1fr)`, columnGap: theme.spacing(GUTTER_SPACING), paddingInline: theme.spacing(1.5), paddingBlock: `0 ${theme.spacing(1.5)}`, alignItems: "start" },
        "&&.MuiChatMessage-roleUser": { gridTemplateColumns: `minmax(0, 1fr) ${theme.spacing(AVATAR_SPACING)}` },
        "&.MuiChatMessage-roleUser .MuiChatMessage-content": { justifySelf: "end" },
        "&.MuiChatMessage-roleUser .MuiChatMessage-bubble": { bgcolor: "primary.main", color: "primary.contrastText" },
        // D2: parts of one message (Steps, Thinking, Approval, reply, ...) are 12px apart; the inline-meta nodes are not parts
        "& .MuiChatMessage-bubble > * + *:not(.MuiChatMessage-inlineMetaSpacer):not(.MuiChatMessage-inlineMeta)": { marginTop: theme.spacing(1.5) },
        ...(agentBubble === "plain" ? plainAgent(theme) : {}),
      },
    },
    messageContent: {
      sx: {
        // the grid cell already excludes the own avatar column; subtract the opposite column
        maxWidth: `calc(100% - ${gap})`,
        width: "fit-content",
        minWidth: 0,
        overflowWrap: "anywhere",
        justifySelf: "start",
        "& .MuiChatMessage-bubble": { borderRadius: 1, padding: theme.spacing(1, 1.5), bgcolor: "action.hover", color: "text.primary" },
      },
    },
  };
}

/** D1/D3: agent messages without a bubble: full width, no fill/padding/radius, meta as a caption under the content. */
function plainAgent(theme: Theme) {
  const agent = "&:not(.MuiChatMessage-roleUser)";
  return {
    [`${agent} .MuiChatMessage-content`]: { width: "100%" },
    [`${agent} .MuiChatMessage-bubble`]: { bgcolor: "transparent", padding: 0, borderRadius: 0, width: "100%" },
    [`${agent} .MuiChatMessage-inlineMetaSpacer`]: { display: "none" },
    [`${agent} .MuiChatMessage-inlineMeta`]: { position: "static", display: "flex", justifyContent: "flex-start", marginTop: theme.spacing(0.5), color: "text.secondary" },
  };
}

/** Per-message avatar from the participants (the message role picks which). */
function avatarSlot(participants: HermesChatProps["participants"]) {
  return function MessageAvatarSlot({ className }: { className?: string }) {
    const { role } = useMessageContext();
    return (
      <Box className={className} sx={{ display: "flex", alignItems: "flex-start" }}>
        <ParticipantAvatar participant={role === "user" ? participants.user : participants.agent} size="sm" />
      </Box>
    );
  };
}

/** The author line is dropped visually (compact header) but stays for screen readers. */
function HiddenAuthor({ children }: { children?: ReactNode }) {
  return <Box component="span" sx={visuallyHidden}>{children}</Box>;
}

const LabelsContext = createContext<ChatLabels>(defaultChatLabels);

/** Paging status as the first item inside the scrolling list: loading row, error + Retry, keyboard "Load earlier", start marker. */
function HistoryBar() {
  const labels = useContext(LabelsContext);
  const { messages, hasMoreHistory, isLoadingHistory, error, loadMoreHistory } = useChat();
  if (!messages.length) return null;
  const failed = error?.source === "history";
  return (
    <Box sx={{ display: "flex", justifyContent: "center", alignItems: "center", gap: 1, px: 1.5, py: 0.5, flexShrink: 0 }}>
      {isLoadingHistory ? (
        <Typography variant="caption" color="text.secondary" role="status">{labels.loadingEarlier}</Typography>
      ) : failed ? (
        <>
          <Typography variant="caption" color="error" role="alert">{labels.loadEarlierFailed}</Typography>
          <Button variant="outlined" color="inherit" onClick={() => void loadMoreHistory()}>{labels.retry}</Button>
        </>
      ) : hasMoreHistory ? (
        <Button variant="text" color="inherit" onClick={() => void loadMoreHistory()}>{labels.loadEarlier}</Button>
      ) : (
        <Typography variant="caption" color="text.secondary">{labels.startOfConversation}</Typography>
      )}
    </Box>
  );
}

function Panel(props: PanelProps) {
  const { urls, target, csrf, history, renderHtml, participants, session, maxMessage, notice, linkedNote, changed, hasEarlier, earlierHref, onTurnEnd, onStreamLost, resetKey, toolbarActions, fit, maxHeight: maxHeightProp, fitHeight, bubbleOppositeGap, agentBubble = "plain" } = props;
  const theme = useTheme();
  const bubbles = useMemo(() => bubbleSlotProps(theme, bubbleOppositeGap, agentBubble), [theme, bubbleOppositeGap, agentBubble]);
  const labels = useMemo<ChatLabels>(() => ({ ...defaultChatLabels, ...props.labels }), [props.labels]);
  const [epoch, setEpoch] = useState(0);
  // A new `resetKey` re-reads `history` (also after New chat) and remounts the ChatBox below.
  const [seenReset, setSeenReset] = useState(resetKey);
  if (seenReset !== resetKey) {
    setSeenReset(resetKey);
    setEpoch(0);
  }
  const onLost = useRef(onStreamLost);
  onLost.current = onStreamLost;
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [said, setSaid] = useState("");
  const [tool, setTool] = useState<HermesToolCall | null>(null);
  const scroller = useRef<HTMLElement | null>(null);
  const { ref, maxHeight } = useFitHeight<HTMLDivElement>(fit || {}, fitHeight && fit !== false);
  const cardMax = fitHeight ? [maxHeight, maxHeightProp].filter((n): n is number => typeof n === "number" && n > 0).reduce<number | undefined>((a, n) => (a === undefined ? n : Math.min(a, n)), undefined) : undefined;

  // After New chat the history is gone: an empty first page.
  const page = useMemo(() => (epoch ? { messages: [], cursor: null, hasMore: false } : history), [epoch, history]);
  const adapter = useMemo(
    () => hermesChatAdapter({ urls, target, csrf, initialPage: page, onStreamLost: (i) => onLost.current?.(i) }),
    [urls, target, csrf, page],
  );
  const initialMessages = useMemo(() => toChatMessages(page.messages), [page]);
  const partRenderers = useMemo(
    () => hermesPartRenderers({
      decide: (ev, choice) => sendApproval(urls.approval ?? "", target, ev, choice, csrf),
      renderHtml,
      onOpenTool: setTool,
      labels,
    }),
    [urls.approval, target, csrf, renderHtml, labels],
  );
  const composer = useMemo(() => composerSlots(labels, maxMessage), [labels, maxMessage]);
  // D5: the history bar scrolls with the thread: first child of the list content (replaces x-chat's styled content: flex column, 8px block padding)
  const listSlots = useMemo(
    () => ({
      messageListContent: forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement> & { ownerState?: unknown }>(function ListContent({ children, ownerState: _o, ...rest }, ref) {
        return (
          <Box ref={ref} {...rest} sx={{ display: "flex", flexDirection: "column", paddingBlock: 1, boxSizing: "border-box" }}>
            <HistoryBar />
            {children}
          </Box>
        );
      }),
    }),
    [],
  );
  const slots = useMemo(
    () => ({
      ...composer.slots,
      messageAvatar: avatarSlot(participants),
      messageAuthorName: HiddenAuthor,
      conversationHeader: () => null,
    }),
    [composer, participants, labels],
  );

  // x-chat only follows appends: open (and re-open after New chat) at the newest message.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    const raf = requestAnimationFrame(() => { el.scrollTop = el.scrollHeight; }); // rows are measured after first paint
    return () => cancelAnimationFrame(raf);
  }, [epoch, resetKey]);

  const reset = async () => {
    setConfirming(false);
    try {
      if (!urls.new || !(await startOver(urls.new, target, csrf))) throw new Error("refused");
      setError("");
      setEpoch((n) => n + 1);
      onTurnEnd?.();
    } catch {
      setError(labels.startOverFailed);
    }
  };

  const earlier = hasEarlier && earlierHref;
  return (
    <Paper
      ref={ref}
      variant="outlined"
      data-testid="hermes-chat"
      sx={{ display: "flex", flexDirection: "column", minHeight: 0, minWidth: 0, bgcolor: "background.paper", overflow: "hidden", maxHeight: cardMax, height: fitHeight ? "auto" : "100%" }}
    >
      <Box
        data-testid="hermes-chat-toolbar"
        sx={{ display: "flex", alignItems: "center", gap: 1, px: 1.5, py: 1, flexShrink: 0, borderBottom: 1, borderColor: "divider" }}
      >
        <ParticipantAvatar participant={participants.agent} size="sm" />
        <Typography variant="subtitle1" component="h2" noWrap sx={{ flex: 1, minWidth: 0 }}>{participants.agent.name}</Typography>
        {earlier && <Link href={earlierHref}>{labels.earlierConversations}</Link>}
        {toolbarActions}
        {session && <SessionInfoButton session={session} labels={labels} agentAvatar={<ParticipantAvatar participant={participants.agent} />} />}
        <Tooltip title={labels.newChat}>
          <IconButton aria-label={labels.newChat} onClick={() => setConfirming(true)}><AddCommentOutlined /></IconButton>
        </Tooltip>
      </Box>
      {(linkedNote || notice || changed || error) && (
        <Box sx={{ display: "flex", flexDirection: "column", gap: 1, px: 1.5, pt: 1, flexShrink: 0 }}>
          {linkedNote && <Typography variant="body2" color="text.secondary">{linkedNote}</Typography>}
          {notice && <Alert severity="warning">{notice}</Alert>}
          {changed && <Typography variant="caption" color="text.secondary" role="status">{labels.changedNote}</Typography>}
          {error && <Alert severity="error" onClose={() => setError("")}>{error}</Alert>}
        </Box>
      )}
      <LabelsContext.Provider value={labels}>
      <ChatBox
        key={`${epoch}:${resetKey ?? ""}`}
        adapter={adapter}
        initialMessages={initialMessages}
        initialActiveConversationId={CONVERSATION}
        currentUser={{ id: USER_AUTHOR_ID, displayName: participants.user.name, role: "user" }}
        members={[
          { id: USER_AUTHOR_ID, displayName: participants.user.name, role: "user" },
          { id: AGENT_AUTHOR_ID, displayName: participants.agent.name, role: "assistant" },
        ]}
        getMessageAuthorId={(m) => m.author?.id ?? (m.role === "user" ? USER_AUTHOR_ID : AGENT_AUTHOR_ID)}
        partRenderers={partRenderers}
        features={{ attachments: false }}
        onFinish={() => { setSaid((s) => (s.endsWith("​") ? labels.replied : labels.replied + "​")); onTurnEnd?.(); }}
        slots={slots}
        slotProps={{
          messageList: { autoScroll: true, slots: listSlots, slotProps: { messageListScroller: { ref: scroller, "aria-live": "off", "aria-label": labels.messageList } } },
          ...bubbles,
        } as never}
        sx={{ flex: "0 1 auto", minHeight: 0, height: "auto", border: 0, bgcolor: "transparent" }}
      />
      </LabelsContext.Provider>
      <Box role="status" data-testid="hermes-said" sx={visuallyHidden}>{said}</Box>
      <ToolDetailDrawer call={tool} open={!!tool} onClose={() => setTool(null)} labels={labels} />
      <Dialog open={confirming} onClose={() => setConfirming(false)}>
        <DialogTitle>{labels.newChatTitle}</DialogTitle>
        <DialogContent><DialogContentText>{labels.newChatBody}</DialogContentText></DialogContent>
        <DialogActions>
          <Button onClick={() => setConfirming(false)}>{labels.cancel}</Button>
          <Button variant="contained" onClick={() => void reset()}>{labels.newChatConfirm}</Button>
        </DialogActions>
      </Dialog>
    </Paper>
  );
}

export function HermesChat(props: HermesChatProps) {
  const theme = useTheme();
  const phone = useMediaQuery(theme.breakpoints.down("md"));
  const labels = { ...defaultChatLabels, ...props.labels };
  const sheet = props.mode === "sheet" || (props.mode !== "inline" && phone);
  // lazy initialiser: mounting on a phone opens the sheet once; closing never reopens it
  const [open, setOpen] = useState(sheet);
  if (!sheet) return <Panel {...props} fitHeight />;
  return (
    <>
      <Button variant="outlined" onClick={() => setOpen(true)}>{labels.chatOpen}</Button>
      <Dialog fullScreen keepMounted open={open} onClose={() => setOpen(false)} aria-label={labels.chat}>
        <Box sx={{ display: "flex", flexDirection: "column", height: "100dvh", p: 1.5, gap: 1 }}>
          <Box sx={{ display: "flex", justifyContent: "flex-end" }}>
            <Button onClick={() => setOpen(false)}>{labels.close}</Button>
          </Box>
          <Box sx={{ flex: 1, minHeight: 0, display: "flex", flexDirection: "column" }}>
            <Panel {...props} fitHeight={false} />
          </Box>
        </Box>
      </Dialog>
    </>
  );
}

export default HermesChat;
