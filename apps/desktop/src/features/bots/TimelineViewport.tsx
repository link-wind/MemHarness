import { useTimelineScroll } from "../chat/useTimelineScroll";
import { useThreadFind, FindActive } from "../chat/useThreadFind";
import { ThreadFindBar } from "../chat/ThreadFindBar";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { BotEvent } from "../../api/types";
import { JumpToLatestButton } from "../chat/JumpToLatestButton";
import { MessageRail, type MessageAnchor } from "../chat/MessageRail";

export interface Reading {
  top: number;
  following: boolean;
  expanded: string[];
}

function nextDetailKey(detail: Element, counts: Map<string, number>): string {
  const scope = detail.closest<HTMLElement>("[data-run]")?.dataset.run ?? "tasks";
  const index = counts.get(scope) ?? 0;
  counts.set(scope, index + 1);
  return `${scope}:${index}`;
}

export function TimelineViewport({
  botId,
  reading,
  visible,
  count,
  last,
  snapKey,
  messages,
  more,
  zh,
  children,
}: {
  botId: string;
  reading: Map<string, Reading>;
  visible: boolean;
  count: number;
  last?: BotEvent;
  snapKey?: string;
  messages: MessageAnchor[];
  more?: () => Promise<unknown>;
  zh: boolean;
  children: ReactNode;
}) {
  const area = useRef<HTMLDivElement>(null);
  const { follow, setFollowing, detach, away, spacer, jumpToLatest, fit } = useTimelineScroll(area, botId, snapKey, visible);
  const find = useThreadFind(area, botId, setFollowing);
  const [unread, setUnread] = useState(0);
  const [paging, setPaging] = useState(false);
  const older = useRef<{ top: number; height: number } | null>(null);
  const previous = useRef(count);

  useLayoutEffect(() => {
    const el = area.current!;
    const saved = reading.get(botId);
    if (saved) {
      setFollowing(saved.following);
      const counts = new Map<string, number>();
      el.querySelectorAll("details").forEach((detail) => {
        detail.open = saved.expanded.includes(nextDetailKey(detail, counts));
      });
      el.scrollTop = saved.top;
    }
    return () => {
      const counts = new Map<string, number>();
      const expanded: string[] = [];
      el.querySelectorAll("details").forEach((detail) => {
        const key = nextDetailKey(detail, counts);
        if (detail.open) expanded.push(key);
      });
      reading.set(botId, { top: el.scrollTop, following: follow.current, expanded });
    };
  }, [botId, reading]);

  useLayoutEffect(() => {
    const el = area.current;
    if (!el || !visible) return;
    if (older.current && !paging) {
      el.scrollTop = older.current.top + el.scrollHeight - older.current.height;
      older.current = null;
    } else if (follow.current) fit();
    else if (!paging && count > previous.current) setUnread((n) => n + count - previous.current);
    previous.current = count;
  }, [count, last?.summary, last?.status, visible, paging]);

  useLayoutEffect(() => {
    if (!away && follow.current) setUnread(0);
  }, [away, snapKey, follow]);

  return (
    <div className="desk-log mc-transcript">
      <div
        className="desk-scroll"
        tabIndex={0}
        ref={area}
      >
        <div className="desk-story chat-column">
          {more && (
            <button
              className="desk-link"
              disabled={paging}
              onClick={async () => {
                const el = area.current!;
                older.current = { top: el.scrollTop, height: el.scrollHeight };
                setFollowing(false);
                setPaging(true);
                try {
                  await more();
                } finally {
                  setPaging(false);
                }
              }}
            >
              {zh ? "加载更早的记录" : "Load earlier activity"}
            </button>
          )}
          <FindActive.Provider value={find.open}>{children}</FindActive.Provider>
        </div>
        <div ref={spacer} aria-hidden="true" />
      </div>
      <ThreadFindBar find={find} zh={zh} />
      <MessageRail
        messages={messages}
        viewport={area}
        zh={zh}
        onJump={detach}
      />
      <JumpToLatestButton visible={away} unread={unread} zh={zh} onClick={jumpToLatest} />
    </div>
  );
}
