import { useEffect, useRef, useState } from 'react';
import { MessageSquare, Send, X } from 'lucide-react';
import { multiplayerClient } from '../store/multiplayerClient';
import type { RoomChatMessage } from '../types/multiplayer';

interface RoomChatDrawerProps {
  variant: 'lobby' | 'race';
  localUid: string;
  open: boolean;
  onToggle: () => void;
  onUnreadChange?: (count: number) => void;
}

function formatMessageTime(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export default function RoomChatDrawer({
  variant,
  localUid,
  open,
  onToggle,
  onUnreadChange,
}: RoomChatDrawerProps) {
  const [messages, setMessages] = useState<RoomChatMessage[]>(() =>
    multiplayerClient.getChatMessages()
  );
  const [draft, setDraft] = useState('');
  const [unreadCount, setUnreadCount] = useState(0);
  const lastSeenIdRef = useRef<string | null>(
    messages.length > 0 ? messages[messages.length - 1].id : null
  );
  const openRef = useRef(open);
  openRef.current = open;
  const listEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    return multiplayerClient.subscribe({
      onChatMessages: (next) => {
        setMessages(next);
        if (next.length === 0) {
          lastSeenIdRef.current = null;
          setUnreadCount(0);
          onUnreadChange?.(0);
          return;
        }
        const latest = next[next.length - 1];
        if (openRef.current) {
          lastSeenIdRef.current = latest.id;
          setUnreadCount(0);
          onUnreadChange?.(0);
          return;
        }
        if (latest.id !== lastSeenIdRef.current) {
          const idx = lastSeenIdRef.current
            ? next.findIndex((m) => m.id === lastSeenIdRef.current)
            : -1;
          const newCount = next
            .slice(idx + 1)
            .filter((m) => m.uid !== localUid).length;
          if (newCount > 0) {
            setUnreadCount(newCount);
            onUnreadChange?.(newCount);
          }
        }
      },
    });
  }, [localUid, onUnreadChange]);

  useEffect(() => {
    if (open) {
      if (messages.length > 0) {
        lastSeenIdRef.current = messages[messages.length - 1].id;
      }
      setUnreadCount(0);
      onUnreadChange?.(0);
      window.setTimeout(() => {
        listEndRef.current?.scrollIntoView({ behavior: 'smooth' });
        if (variant === 'race') {
          inputRef.current?.focus();
        }
      }, 40);
    }
  }, [open, messages.length, variant, onUnreadChange]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const text = draft.trim();
    if (!text) return;
    const sent = multiplayerClient.sendChatMessage(text);
    if (sent) {
      setDraft('');
    }
  };

  if (variant === 'lobby') {
    return (
      <div className="bg-[#0B0D11]/85 border border-white/10 rounded-lg overflow-hidden">
        <button
          type="button"
          onClick={onToggle}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs hover:bg-white/[0.04] transition-colors cursor-pointer"
        >
          <div className="flex items-center gap-2">
            <MessageSquare className="w-3.5 h-3.5 text-cyan-400" />
            <span className="font-semibold text-white uppercase tracking-wider text-[11px]">
              Room Chat
            </span>
            {!open && unreadCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-[#E10600] text-white font-mono text-[10px] font-bold tabular-nums">
                {unreadCount}
              </span>
            )}
          </div>
          <span className="font-mono text-[10px] text-slate-400">
            {open ? 'Hide' : 'Temporary · Clears when room ends'}
          </span>
        </button>

        {open && (
          <div className="border-t border-white/10 flex flex-col">
            <div className="px-3 py-1.5 bg-[#131720]/80 border-b border-white/[0.06] text-[10px] font-mono text-slate-400 flex items-center justify-between">
              <span>Live room only</span>
              <span>Deleted when room ends</span>
            </div>

            <div className="h-44 overflow-y-auto px-3 py-2 space-y-1.5">
              {messages.length === 0 ? (
                <div className="h-full flex items-center justify-center text-[11px] text-slate-500">
                  No messages yet. Say hello to the grid.
                </div>
              ) : (
                messages.map((m) => {
                  const isMine = m.uid === localUid;
                  return (
                    <div
                      key={m.id}
                      className={`text-xs rounded px-2 py-1.5 border ${
                        isMine
                          ? 'bg-[#E10600]/12 border-[#E10600]/30'
                          : 'bg-[#131720] border-white/[0.06]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 mb-0.5">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className="w-1 h-3 rounded-sm shrink-0"
                            style={{ backgroundColor: m.teamColor }}
                          />
                          <span className="font-mono text-[10px] text-cyan-300 font-semibold">
                            {m.driverCode}
                          </span>
                          <span className="text-[11px] text-slate-300 truncate">
                            {m.driverName}
                          </span>
                        </div>
                        <span className="font-mono text-[10px] text-slate-500 tabular-nums shrink-0">
                          {formatMessageTime(m.sentAtMs)}
                        </span>
                      </div>
                      <div className="text-[12px] text-white break-words leading-snug">
                        {m.text}
                      </div>
                    </div>
                  );
                })
              )}
              <div ref={listEndRef} />
            </div>

            <form
              onSubmit={handleSubmit}
              className="p-2 border-t border-white/10 flex items-center gap-2 bg-[#0B0D11]"
            >
              <input
                ref={inputRef}
                type="text"
                maxLength={240}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.stopPropagation()}
                placeholder="Type a message..."
                className="flex-1 bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
              />
              <button
                type="submit"
                disabled={!draft.trim()}
                className="px-3 py-1.5 rounded bg-[#E10600] hover:bg-[#c50500] disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1 cursor-pointer"
                aria-label="Send message"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        )}
      </div>
    );
  }

  // Race / post-finish compact drawer (solid dark surface — no backdrop-blur over WebGL)
  if (!open) return null;

  return (
    <div
      className="pointer-events-auto w-[min(22rem,calc(100vw-1.5rem))] bg-[#0B0D11]/95 border border-white/18 rounded-lg shadow-2xl overflow-hidden flex flex-col"
      onKeyDown={(e) => e.stopPropagation()}
      onKeyUp={(e) => e.stopPropagation()}
    >
      <div className="px-3 py-2 bg-[#131720] border-b border-white/10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <MessageSquare className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="text-[11px] font-mono uppercase tracking-wider font-semibold text-white">
            Room Chat
          </span>
          <span className="text-[10px] font-mono text-slate-400 truncate">
            · Temporary
          </span>
        </div>
        <button
          type="button"
          onClick={onToggle}
          className="text-slate-400 hover:text-white cursor-pointer p-0.5"
          aria-label="Close Room Chat"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      <div className="h-44 overflow-y-auto px-2.5 py-2 space-y-1.5">
        {messages.length === 0 ? (
          <div className="h-full flex items-center justify-center text-[11px] text-slate-500">
            Temporary chat — clears when room ends.
          </div>
        ) : (
          messages.map((m) => {
            const isMine = m.uid === localUid;
            return (
              <div
                key={m.id}
                className={`text-xs rounded px-2 py-1 border ${
                  isMine
                    ? 'bg-[#E10600]/14 border-[#E10600]/30'
                    : 'bg-[#131720] border-white/[0.06]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-1 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: m.teamColor }}
                    />
                    <span className="font-mono text-[10px] text-cyan-300 font-semibold">
                      {m.driverCode}
                    </span>
                    <span className="text-[10.5px] text-slate-400 truncate">
                      {m.driverName}
                    </span>
                  </div>
                  <span className="font-mono text-[9.5px] text-slate-500 tabular-nums shrink-0">
                    {formatMessageTime(m.sentAtMs)}
                  </span>
                </div>
                <div className="text-[11.5px] text-white break-words leading-snug mt-0.5">
                  {m.text}
                </div>
              </div>
            );
          })
        )}
        <div ref={listEndRef} />
      </div>

      <form
        onSubmit={handleSubmit}
        className="p-2 border-t border-white/10 flex items-center gap-1.5 bg-[#0B0D11]"
      >
        <input
          ref={inputRef}
          type="text"
          maxLength={240}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.code === 'Escape') {
              onToggle();
            }
          }}
          placeholder="Message room..."
          className="flex-1 bg-[#131720] border border-white/15 rounded px-2.5 py-1.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-cyan-400"
        />
        <button
          type="submit"
          disabled={!draft.trim()}
          className="px-2.5 py-1.5 rounded bg-[#E10600] hover:bg-[#c50500] disabled:opacity-45 text-white text-xs font-semibold cursor-pointer"
          aria-label="Send message"
        >
          <Send className="w-3.5 h-3.5" />
        </button>
      </form>
    </div>
  );
}
