"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowLeft,
  ArrowRight,
  Compass,
  Pause,
  Play,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { askOrgAssistant } from "@/lib/firebase/callables";
import { resolveActiveOrganization } from "@/lib/firebase/workspace";
import { matchGuideTopic, TOUR_STEPS, type TourStep } from "@/lib/tour-steps";

type TourStatus = "prompt" | "active" | "paused" | "completed" | "dismissed";

interface StoredTourState {
  status: TourStatus;
  stepIndex: number;
}

const STORAGE_KEY = "orfice.tour.state.v1";

const QUICK_PROMPTS = [
  "How do I upload my bank account details?",
  "How can a supervisor send a query or payslip?",
  "Where does the CFO notify staff of paid salaries?",
  "Show a live workspace summary",
];

function readTourState(): StoredTourState {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return { status: "prompt", stepIndex: 0 };
    const parsed = JSON.parse(raw) as Partial<StoredTourState>;
    const idx =
      typeof parsed.stepIndex === "number" && parsed.stepIndex >= 0 && parsed.stepIndex < TOUR_STEPS.length
        ? parsed.stepIndex
        : 0;
    const validStatuses: TourStatus[] = ["prompt", "active", "paused", "completed", "dismissed"];
    const status = validStatuses.includes(parsed.status as TourStatus) ? (parsed.status as TourStatus) : "prompt";
    return { status, stepIndex: idx };
  } catch {
    return { status: "prompt", stepIndex: 0 };
  }
}

function writeTourState(state: StoredTourState) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage errors
  }
}

export function TourGuide({ currentPath }: { currentPath: string }) {
  const router = useRouter();
  const [hydrated, setHydrated] = useState(false);
  const [status, setStatus] = useState<TourStatus>("dismissed");
  const [stepIndex, setStepIndex] = useState(0);
  const [mode, setMode] = useState<"tour" | "ai">("tour");
  const [aiOpenStandalone, setAiOpenStandalone] = useState(false);

  const [orgId, setOrgId] = useState("");
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [suggestedStep, setSuggestedStep] = useState<{ step: TourStep; stepIndex: number } | null>(null);
  const [asking, setAsking] = useState(false);
  const [askError, setAskError] = useState("");

  useEffect(() => {
    const saved = readTourState();
    setStatus(saved.status);
    setStepIndex(saved.stepIndex);
    setHydrated(true);

    resolveActiveOrganization()
      .then(({ orgId: resolved }) => {
        if (resolved) setOrgId(resolved);
      })
      .catch(() => {});
  }, []);

  // Broadcast active tour target route so AppLayout highlights matching nav item
  useEffect(() => {
    if (!hydrated) return;
    const activeRoute =
      status === "active" && mode === "tour" ? TOUR_STEPS[stepIndex]?.route || "" : "";
    window.dispatchEvent(new CustomEvent("orfice:tour-step", { detail: { route: activeRoute } }));
  }, [hydrated, status, stepIndex, mode]);

  function persist(nextStatus: TourStatus, nextStep = stepIndex) {
    setStatus(nextStatus);
    setStepIndex(nextStep);
    writeTourState({ status: nextStatus, stepIndex: nextStep });
  }

  function goToStep(index: number, nextStatus: TourStatus = "active") {
    const clamped = Math.max(0, Math.min(TOUR_STEPS.length - 1, index));
    persist(nextStatus, clamped);
    setMode("tour");
    setAiOpenStandalone(false);
    const targetRoute = TOUR_STEPS[clamped].route;
    if (currentPath !== targetRoute) {
      router.push(targetRoute);
    }
  }

  function startTour(fromIndex = 0) {
    goToStep(fromIndex, "active");
  }

  function pauseTour() {
    persist("paused", stepIndex);
    setAiOpenStandalone(false);
  }

  function resumeTour() {
    goToStep(stepIndex, "active");
  }

  function finishOrDismiss(nextStatus: "completed" | "dismissed") {
    persist(nextStatus, stepIndex);
    setAiOpenStandalone(false);
  }

  async function submitQuestion(e?: React.FormEvent, preset?: string) {
    if (e) e.preventDefault();
    const q = (preset ?? question).trim();
    if (!q) return;
    setQuestion(q);
    setAsking(true);
    setAskError("");

    const matched = matchGuideTopic(q);
    setSuggestedStep({ step: matched.step, stepIndex: matched.stepIndex });

    try {
      if (orgId) {
        const res = await askOrgAssistant({ organizationId: orgId, question: q });
        setAnswer(res.answer);
      } else {
        setAnswer(
          `${matched.quickTip}\n\nWhat you can do there:\n• ${matched.step.capabilities.join("\n• ")}`
        );
      }
    } catch (err: any) {
      setAnswer(`${matched.quickTip}\n\nWhat you can do there:\n• ${matched.step.capabilities.join("\n• ")}`);
      setAskError(err?.message ? `Live workspace metrics unavailable (${err.message}); showing feature guide instead.` : "");
    } finally {
      setAsking(false);
    }
  }

  if (!hydrated) return null;

  const step = TOUR_STEPS[stepIndex] || TOUR_STEPS[0];
  const isPanelOpen = status === "active" || aiOpenStandalone;

  return (
    <>
      <div style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
        {status === "paused" ? (
          <button
            type="button"
            className="btn"
            onClick={resumeTour}
            style={{ padding: "8px 12px", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <Play size={14} />
            Resume tour ({stepIndex + 1}/{TOUR_STEPS.length})
          </button>
        ) : (
          <button
            type="button"
            className="btn secondary"
            onClick={() => {
              if (status === "active") {
                pauseTour();
              } else {
                startTour(status === "completed" ? 0 : stepIndex);
              }
            }}
            style={{ padding: "8px 12px", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            <Compass size={15} />
            {status === "active" ? "Pause tour" : "Tour"}
          </button>
        )}

        <button
          type="button"
          className="btn secondary"
          onClick={() => {
            setMode("ai");
            setAiOpenStandalone((prev) => !prev || status === "active");
          }}
          style={{ padding: "8px 11px", fontSize: 13, display: "inline-flex", alignItems: "center", gap: 6 }}
          title="Ask ORFFICE AI Guide"
        >
          <Sparkles size={14} />
          Ask AI
        </button>
      </div>

      {status === "prompt" && !aiOpenStandalone && (
        <aside className="tour-card no-print" role="dialog" aria-label="ORFFICE Interactive Tour Prompt">
          <div className="row" style={{ marginBottom: 8 }}>
            <span className="pill">
              <Compass size={13} style={{ marginRight: 5 }} />
              WORKSPACE TOUR
            </span>
            <button
              type="button"
              className="pwa-icon-btn"
              onClick={() => finishOrDismiss("dismissed")}
              aria-label="Close welcome tour prompt"
            >
              <X size={15} />
            </button>
          </div>
          <h3 style={{ margin: "6px 0" }}>New to ORFFICE?</h3>
          <p className="muted" style={{ fontSize: 13, lineHeight: 1.5, margin: "0 0 14px" }}>
            Take a quick 9-step walkthrough showing what every tool does. You can pause and resume anytime, or ask our AI assistant directly for what you need.
          </p>
          <div className="row" style={{ justifyContent: "flex-start", flexWrap: "wrap" }}>
            <button type="button" className="btn" onClick={() => startTour(0)}>
              Start tour
            </button>
            <button
              type="button"
              className="btn secondary"
              onClick={() => {
                setMode("ai");
                setAiOpenStandalone(true);
              }}
            >
              Ask AI what I need
            </button>
            <button type="button" className="btn secondary" onClick={() => finishOrDismiss("dismissed")}>
              Not now
            </button>
          </div>
        </aside>
      )}

      {isPanelOpen && (
        <aside className="tour-card no-print" role="dialog" aria-label="ORFFICE Tour Guide & AI Assistant">
          <div className="row" style={{ marginBottom: 10 }}>
            <div className="row" style={{ gap: 6 }}>
              <button
                type="button"
                className={mode === "tour" ? "btn" : "btn secondary"}
                style={{ padding: "6px 10px", fontSize: 12 }}
                onClick={() => {
                  setMode("tour");
                  if (status !== "active") startTour(stepIndex);
                }}
              >
                Tour ({stepIndex + 1}/{TOUR_STEPS.length})
              </button>
              <button
                type="button"
                className={mode === "ai" ? "btn" : "btn secondary"}
                style={{ padding: "6px 10px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                onClick={() => setMode("ai")}
              >
                <Sparkles size={13} />
                Ask AI
              </button>
            </div>

            <div className="row" style={{ gap: 6 }}>
              {status === "active" && (
                <button
                  type="button"
                  className="btn secondary"
                  onClick={pauseTour}
                  style={{ padding: "5px 9px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                  title="Pause tour and continue later"
                >
                  <Pause size={12} />
                  Pause
                </button>
              )}
              <button
                type="button"
                className="pwa-icon-btn"
                onClick={() => finishOrDismiss("dismissed")}
                aria-label="Close guide"
                title="Close guide"
              >
                <X size={15} />
              </button>
            </div>
          </div>

          {mode === "tour" ? (
            <div>
              <div style={{ display: "flex", gap: 4, marginBottom: 10 }}>
                {TOUR_STEPS.map((s, idx) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-label={`Jump to step ${idx + 1}: ${s.title}`}
                    title={`${idx + 1}. ${s.title}`}
                    onClick={() => goToStep(idx)}
                    style={{
                      flex: 1,
                      height: 6,
                      borderRadius: 99,
                      border: 0,
                      padding: 0,
                      background: idx <= stepIndex ? "#4263eb" : "#dce1ea",
                    }}
                  />
                ))}
              </div>

              <div className="row" style={{ marginBottom: 4 }}>
                <span className="pill">{step.label}</span>
                <span className="muted" style={{ fontSize: 11 }}>{step.audience}</span>
              </div>

              <h3 style={{ margin: "6px 0 4px", fontSize: 18 }}>{step.title}</h3>
              <p className="muted" style={{ fontSize: 13, lineHeight: 1.5, margin: "0 0 10px" }}>{step.summary}</p>

              <ul style={{ margin: "0 0 14px", paddingLeft: 18, fontSize: 12.5, lineHeight: 1.55, color: "#2d3954" }}>
                {step.capabilities.map((cap) => (
                  <li key={cap} style={{ marginBottom: 4 }}>{cap}</li>
                ))}
              </ul>

              {currentPath !== step.route && (
                <div style={{ marginBottom: 10 }}>
                  <button
                    type="button"
                    className="btn secondary"
                    style={{ width: "100%", padding: "8px 10px", fontSize: 12 }}
                    onClick={() => router.push(step.route)}
                  >
                    Open {step.label} page ({step.route})
                  </button>
                </div>
              )}

              <div className="row" style={{ justifyContent: "space-between", gap: 8 }}>
                <div className="row" style={{ gap: 6 }}>
                  <button
                    type="button"
                    className="btn secondary"
                    disabled={stepIndex === 0}
                    onClick={() => goToStep(stepIndex - 1)}
                    style={{ padding: "8px 11px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 4 }}
                  >
                    <ArrowLeft size={13} />
                    Back
                  </button>
                  <button
                    type="button"
                    className="btn secondary"
                    onClick={() => goToStep(0)}
                    title="Restart from step 1"
                    style={{ padding: "8px 10px", fontSize: 12 }}
                  >
                    <RotateCcw size={13} />
                  </button>
                </div>

                {stepIndex < TOUR_STEPS.length - 1 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => goToStep(stepIndex + 1)}
                    style={{ padding: "8px 14px", fontSize: 12, display: "inline-flex", alignItems: "center", gap: 5 }}
                  >
                    Next: {TOUR_STEPS[stepIndex + 1].label}
                    <ArrowRight size={13} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => finishOrDismiss("completed")}
                    style={{ padding: "8px 14px", fontSize: 12 }}
                  >
                    Finish tour
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div>
              <h3 style={{ margin: "2px 0 4px", fontSize: 17 }}>Ask AI Assistant</h3>
              <p className="muted" style={{ fontSize: 12.5, margin: "0 0 10px" }}>
                Ask how to do anything in ORFFICE, where to find a feature, or ask for a live workspace status check.
              </p>

              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 10 }}>
                {QUICK_PROMPTS.map((qp) => (
                  <button
                    key={qp}
                    type="button"
                    className="btn secondary"
                    disabled={asking}
                    onClick={() => submitQuestion(undefined, qp)}
                    style={{ padding: "4px 8px", fontSize: 11, textAlign: "left" }}
                  >
                    {qp}
                  </button>
                ))}
              </div>

              <form onSubmit={(e) => submitQuestion(e)} style={{ display: "flex", gap: 6 }}>
                <input
                  required
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  placeholder="Ask what you need…"
                  style={{
                    flex: 1,
                    border: "1px solid #dce1ea",
                    borderRadius: 10,
                    padding: "9px 11px",
                    fontSize: 13,
                    background: "white",
                  }}
                />
                <button type="submit" className="btn" disabled={asking} style={{ padding: "9px 12px", fontSize: 12 }}>
                  {asking ? "…" : "Ask"}
                </button>
              </form>

              {askError && (
                <p className="muted" style={{ fontSize: 11.5, margin: "8px 0 0" }}>
                  {askError}
                </p>
              )}

              {answer && (
                <div
                  style={{
                    marginTop: 10,
                    padding: 11,
                    borderRadius: 10,
                    background: "#f7f9ff",
                    border: "1px solid #e3e9ff",
                    maxHeight: 200,
                    overflowY: "auto",
                  }}
                >
                  <pre style={{ margin: 0, whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 12.5, lineHeight: 1.5 }}>
                    {answer}
                  </pre>
                  {suggestedStep && (
                    <div style={{ marginTop: 8, display: "flex", gap: 6, flexWrap: "wrap" }}>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: "5px 9px", fontSize: 11.5 }}
                        onClick={() => {
                          router.push(suggestedStep.step.route);
                          setAiOpenStandalone(false);
                        }}
                      >
                        Go to {suggestedStep.step.label} →
                      </button>
                      <button
                        type="button"
                        className="btn secondary"
                        style={{ padding: "5px 9px", fontSize: 11.5 }}
                        onClick={() => goToStep(suggestedStep.stepIndex, "active")}
                      >
                        Tour {suggestedStep.step.label}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </aside>
      )}
    </>
  );
}
