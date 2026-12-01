import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  BookOpen,
  Check,
  Feather,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  X,
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { askBookAgent } from '../services/ai';
import type {
  AgentBuildProgress,
  AgentBuildResult,
  BookAgentMessage,
  BookAgentPlan,
} from '../types';
import './book-agent.css';

interface BookAgentChatProps {
  open: boolean;
  onClose: () => void;
  onBuild: (
    plan: BookAgentPlan,
    onProgress: (progress: AgentBuildProgress) => void,
    isCancelled: () => boolean
  ) => Promise<AgentBuildResult>;
  onOpenProject: (projectId: string) => void;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
}

const GREETING =
  "Tell me what you'd like to write — one sentence is enough. I'll ask only what I need, then build the book with you.";

const STARTERS = [
  'A cozy mystery set in a small coastal town',
  'A practical guide to sleeping better',
  'A picture book about a brave little lighthouse',
];

function createId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Build a provider-safe transcript: no synthetic greeting, no empty turns, no
 * two messages from the same role in a row.
 */
function toApiMessages(messages: ChatMessage[]): BookAgentMessage[] {
  const transcript: BookAgentMessage[] = [];
  for (const message of messages) {
    if (message.id === 'greeting') continue;
    const content = message.content.trim();
    if (!content) continue;
    const previous = transcript[transcript.length - 1];
    if (previous && previous.role === message.role) {
      transcript[transcript.length - 1] = {
        ...previous,
        content: `${previous.content}\n\n${content}`,
      };
    } else {
      transcript.push({ role: message.role, content });
    }
  }
  while (transcript.length > 0 && transcript[0].role === 'assistant') {
    transcript.shift();
  }
  return transcript;
}

function formatLength(plan: BookAgentPlan) {
  if (plan.bookType === 'childrens') {
    return plan.childrensPageCount > 0
      ? `${plan.childrensPageCount} pages`
      : 'Picture book';
  }
  return plan.chapterCount > 0
    ? `${plan.chapterCount} chapters`
    : 'Chapter book';
}

export function BookAgentChat({
  open,
  onClose,
  onBuild,
  onOpenProject,
}: BookAgentChatProps) {
  const dialogRef = useModalDialog(open);
  const shellRef = useRef<HTMLDivElement>(null);
  const logRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const cancelRef = useRef(false);

  const [messages, setMessages] = useState<ChatMessage[]>([
    { id: 'greeting', role: 'assistant', content: GREETING },
  ]);
  const [suggestions, setSuggestions] = useState<string[]>(STARTERS);
  const [input, setInput] = useState('');
  const [isThinking, setIsThinking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plan, setPlan] = useState<BookAgentPlan | null>(null);
  const [isBuilding, setIsBuilding] = useState(false);
  const [buildProgress, setBuildProgress] = useState<AgentBuildProgress | null>(null);
  const [buildResult, setBuildResult] = useState<AgentBuildResult | null>(null);

  // Keep the composer above the iOS keyboard by tracking the visual viewport.
  useEffect(() => {
    if (!open || typeof window === 'undefined' || !window.visualViewport) return;
    const viewport = window.visualViewport;
    const apply = () => {
      document.documentElement.style.setProperty(
        '--agent-vvh',
        `${Math.round(viewport.height)}px`
      );
    };
    apply();
    viewport.addEventListener('resize', apply);
    viewport.addEventListener('scroll', apply);
    return () => {
      viewport.removeEventListener('resize', apply);
      viewport.removeEventListener('scroll', apply);
      document.documentElement.style.removeProperty('--agent-vvh');
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const timer = window.setTimeout(() => {
      if (
        typeof window !== 'undefined' &&
        window.matchMedia('(pointer: fine)').matches
      ) {
        inputRef.current?.focus();
      } else {
        // Move focus off the close button on touch devices without opening the keyboard.
        shellRef.current?.focus({ preventScroll: true });
      }
    }, 120);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const log = logRef.current;
    if (!log) return;
    const reduceMotion =
      typeof window !== 'undefined' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    log.scrollTo({
      top: log.scrollHeight,
      behavior: reduceMotion ? 'auto' : 'smooth',
    });
  }, [messages, isThinking, buildProgress, buildResult, open]);

  const sendMessage = async (text: string) => {
    const content = text.trim();
    if (!content || isThinking || isBuilding || buildResult?.ok) return;

    const userMessage: ChatMessage = { id: createId(), role: 'user', content };
    const nextMessages = [...messages, userMessage];
    setMessages(nextMessages);
    setInput('');
    setSuggestions([]);
    setPlan(null);
    setError(null);
    setIsThinking(true);

    try {
      const reply = await askBookAgent(toApiMessages(nextMessages));
      setMessages((previous) => [
        ...previous,
        { id: createId(), role: 'assistant', content: reply.reply },
      ]);
      setSuggestions(reply.suggestions);
      if (reply.ready) setPlan(reply.plan);
      // A new answer means the author is planning again; let the finished-build
      // card give way to the fresh plan unless the build itself succeeded.
      if (!buildResult?.ok) {
        setBuildResult(null);
        setBuildProgress(null);
      }
    } catch (caught: any) {
      const message =
        caught?.message ||
        'I could not reach the planning service. Check your connection and try again.';
      setError(message);
      setSuggestions(['Try again']);
    } finally {
      setIsThinking(false);
    }
  };

  const handleStop = () => {
    cancelRef.current = true;
    setBuildProgress((previous) =>
      previous
        ? { ...previous, label: 'Finishing the current chapter, then stopping…' }
        : previous
    );
  };

  const handleBuild = async () => {
    if (!plan || isBuilding) return;
    cancelRef.current = false;
    setIsBuilding(true);
    setBuildResult(null);
    setError(null);
    setBuildProgress({
      phase: 'preparing',
      completed: 0,
      total: plan.bookType === 'childrens' ? 1 : Math.max(plan.chapterCount, 1),
      label: 'Preparing your project',
    });
    setMessages((previous) => [
      ...previous,
      {
        id: createId(),
        role: 'assistant',
        content:
          plan.bookType === 'childrens'
            ? `Building “${plan.title}” now — I'll write the storyboard and set up every page.`
            : `Building “${plan.title}” now — I'll outline it, then write each chapter. You can follow along here.`,
      },
    ]);

    try {
      const result = await onBuild(
        plan,
        (progress) => setBuildProgress(progress),
        () => cancelRef.current
      );
      setBuildResult(result);
      setMessages((previous) => [
        ...previous,
        {
          id: createId(),
          role: 'assistant',
          content: result.ok
            ? result.cancelled
              ? 'Stopped where you asked. Everything written so far is saved — open the book to keep going.'
              : `Done. “${result.title || plan.title}” is ready for you to read, edit, and export.`
            : `I hit a problem while building the book: ${
                result.error || 'the writing service stopped responding.'
              }`,
        },
      ]);
    } catch (caught: any) {
      const result: AgentBuildResult = {
        ok: false,
        error:
          caught?.message ||
          'The build stopped unexpectedly. Your project was saved with whatever finished.',
      };
      setBuildResult(result);
      setMessages((previous) => [
        ...previous,
        {
          id: createId(),
          role: 'assistant',
          content: `I hit a problem while building the book: ${result.error}`,
        },
      ]);
    } finally {
      setIsBuilding(false);
    }
  };

  const requestClose = () => {
    if (
      isBuilding &&
      !window.confirm(
        'Your book is still being written. Close the planner and let it keep building in your library?'
      )
    ) {
      return;
    }
    onClose();
  };

  const startOver = () => {
    if (isBuilding) return;
    setMessages([{ id: 'greeting', role: 'assistant', content: GREETING }]);
    setSuggestions(STARTERS);
    setInput('');
    setError(null);
    setPlan(null);
    setBuildProgress(null);
    setBuildResult(null);
    inputRef.current?.focus();
  };

  const buildSucceeded = Boolean(buildResult?.ok);
  const showPlan =
    plan && !isBuilding && !buildResult && !isThinking && messages.length > 1;
  const showBuild = isBuilding || Boolean(buildResult);
  const progressPercent =
    buildProgress &&
    buildProgress.phase === 'chapter' &&
    buildProgress.total > 0
      ? Math.max(
          4,
          Math.min(100, Math.round((buildProgress.completed / buildProgress.total) * 100))
        )
      : null;

  return (
    <dialog
      ref={dialogRef}
      className="agent-dialog"
      aria-labelledby="agent-title"
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
    >
      <div className="agent-shell" ref={shellRef} tabIndex={-1}>
        <header className="agent-head">
          <span className="agent-avatar" aria-hidden="true">
            <Feather size={18} />
          </span>
          <div className="agent-head-copy">
            <h2 id="agent-title">Book agent</h2>
            <p>
              {isBuilding
                ? 'Building your book'
                : isThinking
                  ? 'Thinking'
                  : buildResult
                    ? buildResult.ok
                      ? buildResult.cancelled
                        ? 'Build stopped'
                        : 'Book ready'
                      : 'Needs attention'
                    : showPlan
                      ? 'Plan ready'
                      : 'Planning together'}
            </p>
          </div>
          {messages.length > 1 && !isBuilding && (
            <button
              type="button"
              className="agent-icon-button"
              onClick={startOver}
              aria-label="Start a new conversation"
              title="Start over"
            >
              <RotateCcw size={18} />
            </button>
          )}
          <button
            type="button"
            className="agent-icon-button"
            onClick={requestClose}
            aria-label="Close book agent"
          >
            <X size={21} />
          </button>
        </header>

        <div
          ref={logRef}
          className="agent-log"
          role="log"
          aria-live="polite"
          aria-relevant="additions"
          aria-busy={isThinking}
        >
          {messages.map((message) => (
            <article
              key={message.id}
              className={`agent-message agent-message-${message.role}`}
            >
              {message.role === 'assistant' && (
                <span className="agent-message-mark" aria-hidden="true">
                  <Feather size={13} />
                </span>
              )}
              <div className="agent-bubble">
                {message.content.split(/\n{2,}/).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            </article>
          ))}

          {isThinking && (
            <article className="agent-message agent-message-assistant">
              <span className="agent-message-mark" aria-hidden="true">
                <Feather size={13} />
              </span>
              <div className="agent-bubble agent-typing" aria-label="Lore is thinking">
                <span />
                <span />
                <span />
              </div>
            </article>
          )}

          {error && (
            <div className="agent-error" role="alert">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)}>
                Dismiss
              </button>
            </div>
          )}

          {showPlan && plan && (
            <section className="agent-plan" aria-labelledby="agent-plan-title">
              <div className="agent-plan-top">
                <span className="agent-plan-kicker">
                  <Check size={13} aria-hidden="true" /> Plan ready
                </span>
                <span className="agent-plan-format">
                  {plan.bookType === 'childrens' ? 'Picture book' : 'Manuscript'}
                </span>
              </div>
              <h3 id="agent-plan-title">{plan.title}</h3>
              <p className="agent-plan-description">{plan.description}</p>
              <dl className="agent-plan-facts">
                <div>
                  <dt>Length</dt>
                  <dd>{formatLength(plan)}</dd>
                </div>
                <div>
                  <dt>Audience</dt>
                  <dd>{plan.audience || 'General readers'}</dd>
                </div>
                {plan.genre && (
                  <div>
                    <dt>Genre</dt>
                    <dd>{plan.genre}</dd>
                  </div>
                )}
                {plan.tone && (
                  <div>
                    <dt>Tone</dt>
                    <dd>{plan.tone}</dd>
                  </div>
                )}
              </dl>
              <div className="agent-plan-actions">
                <button type="button" className="agent-primary" onClick={() => void handleBuild()}>
                  <Sparkles size={17} aria-hidden="true" />
                  Build this book
                </button>
                <button
                  type="button"
                  className="agent-secondary"
                  onClick={() => {
                    setPlan(null);
                    setSuggestions([]);
                    inputRef.current?.focus();
                  }}
                >
                  Keep refining
                </button>
              </div>
              <p className="agent-plan-note">
                {plan.bookType === 'childrens'
                  ? 'Lore writes the storyboard and page text. You illustrate and fine-tune in the studio.'
                  : `Lore writes the outline and ${
                      plan.chapterCount > 0 ? `all ${plan.chapterCount} chapters` : 'every chapter'
                    }. Everything stays editable.`}
              </p>
            </section>
          )}

          {showBuild && (
            <section
              className={`agent-build${buildResult?.ok ? ' is-complete' : ''}`}
              aria-live="polite"
            >
              <div className="agent-build-head">
                <span className="agent-build-icon" aria-hidden="true">
                  {buildResult?.ok ? (
                    <Check size={18} />
                  ) : buildResult ? (
                    <X size={18} />
                  ) : (
                    <Loader2 size={18} className="agent-spin" />
                  )}
                </span>
                <div>
                  <strong>
                    {buildResult?.ok
                      ? buildResult.cancelled
                        ? 'Build stopped'
                        : 'Your book is ready'
                      : buildResult
                        ? 'Build needs attention'
                        : 'Building your book'}
                  </strong>
                  <span>
                    {buildResult?.error
                      ? buildResult.error
                      : buildProgress?.label || 'Getting started'}
                  </span>
                </div>
              </div>

              {!buildResult && buildProgress && (
                <div className="agent-build-progress">
                  <div
                    className="agent-build-bar"
                    role="progressbar"
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-valuenow={progressPercent ?? undefined}
                    aria-label="Book build progress"
                  >
                    <span
                      style={{
                        width: progressPercent === null ? '28%' : `${progressPercent}%`,
                      }}
                      className={progressPercent === null ? 'is-indeterminate' : undefined}
                    />
                  </div>
                  {buildProgress.total > 1 && (
                    <p>
                      {Math.min(buildProgress.completed + 1, buildProgress.total)} of{' '}
                      {buildProgress.total}
                    </p>
                  )}
                </div>
              )}

              {!buildResult && isBuilding && plan?.bookType !== 'childrens' && (
                <div className="agent-build-actions">
                  <button type="button" className="agent-secondary" onClick={handleStop}>
                    <Square size={14} aria-hidden="true" /> Stop after this chapter
                  </button>
                </div>
              )}

              {buildResult?.projectId && (
                <div className="agent-build-actions">
                  <button
                    type="button"
                    className="agent-primary"
                    onClick={() => onOpenProject(buildResult.projectId!)}
                  >
                    <BookOpen size={17} aria-hidden="true" />
                    {buildResult.ok && !buildResult.cancelled
                      ? 'Open your book'
                      : 'Open work in progress'}
                  </button>
                </div>
              )}
            </section>
          )}
        </div>

        <div className="agent-composer-area">
          {buildSucceeded ? (
            <div className="agent-complete-bar">
              <p>
                Your book is saved in the library.
                <br />
                Start a new conversation to plan another.
              </p>
              <button
                type="button"
                className="agent-secondary"
                onClick={startOver}
              >
                <RotateCcw size={16} aria-hidden="true" />
                Plan another book
              </button>
            </div>
          ) : (
            <>
              {suggestions.length > 0 && !isThinking && !isBuilding && !buildResult && (
                <div className="agent-suggestions" aria-label="Suggested replies">
                  {suggestions.map((suggestion) => (
                    <button
                      type="button"
                      key={suggestion}
                      onClick={() => void sendMessage(suggestion)}
                    >
                      {suggestion}
                    </button>
                  ))}
                </div>
              )}
              <form
                className="agent-composer"
                onSubmit={(event) => {
                  event.preventDefault();
                  void sendMessage(input);
                }}
              >
                <label className="sr-only" htmlFor="agent-input">
                  Message the book agent
                </label>
                <textarea
                  id="agent-input"
                  ref={inputRef}
                  rows={1}
                  value={input}
                  maxLength={2000}
                  disabled={isThinking || isBuilding}
                  placeholder={
                    isBuilding
                      ? 'Lore is writing your book…'
                      : plan
                        ? 'Adjust the plan or ask a question'
                        : 'Describe the book you want to write'
                  }
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' && !event.shiftKey) {
                      event.preventDefault();
                      void sendMessage(input);
                    }
                  }}
                />
                <button
                  type="submit"
                  className="agent-send"
                  aria-label="Send message"
                  disabled={!input.trim() || isThinking || isBuilding}
                >
                  <ArrowUp size={20} />
                </button>
              </form>
              <p className="agent-composer-hint">
                Enter to send · Shift + Enter for a new line
              </p>
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}
