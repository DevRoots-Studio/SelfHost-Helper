import { useState } from "react";
import { useLater } from "../../lib/later";
import { Note } from "./note";

const STEPS = {
  waiting: "Press the letterbox to send a push.",
  building: "A push came in. Building the new version.",
  running: "The new version is running. Send another?",
};

/** The letterbox: post a push, and the new version goes live. */
export function Letterbox() {
  const later = useLater();
  const [step, setStep] = useState<keyof typeof STEPS>("waiting");
  const post = () => {
    if (step === "building") return;
    setStep("building");
    later(() => {
      setStep("running");
    }, 2200);
  };
  return (
    <>
      <Note>{STEPS[step]}</Note>
      <button
        type="button"
        className="letterbox"
        data-step={step}
        aria-label="Send a push"
        onClick={post}
      >
        <svg viewBox="0 0 240 280" aria-hidden>
          <defs>
            <clipPath id="above-slot">
              <rect width="240" height="127" y="-20" />
            </clipPath>
          </defs>
          <rect x="108" y="180" width="24" height="100" className="post" />
          <path d="M30 206V116a50 50 0 0 1 50-50h80a50 50 0 0 1 50 50v90Z" className="box" />
          <rect x="56" y="100" width="128" height="14" rx="7" className="mouth" />
          <g clipPath="url(#above-slot)">
            <g className="letter">
              <rect x="70" y="42" width="100" height="72" rx="8" />
              <path d="m78 51 42 32 42-32" />
            </g>
          </g>
          <circle cx="182" cy="172" r="8" className="lamp" />
        </svg>
      </button>
    </>
  );
}
