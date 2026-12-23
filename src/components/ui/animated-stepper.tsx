"use client";

import { AnimatePresence, motion, type Variants } from "framer-motion";
import { Check } from "lucide-react";
import React, { Children, useLayoutEffect, useRef, useState, type ReactNode } from "react";

interface StepperProps {
  children: ReactNode;
  initialStep?: number;
  onStepChange?: (step: number) => void;
  onFinalStepCompleted?: () => void;
  backButtonText?: string;
  nextButtonText?: string;
  completeButtonText?: string;
  nextDisabled?: (step: number) => boolean;
  disableStepIndicators?: boolean;
  className?: string;
}

export function AnimatedStepper({
  children,
  initialStep = 1,
  onStepChange = () => {},
  onFinalStepCompleted = () => {},
  backButtonText = "Back",
  nextButtonText = "Continue",
  completeButtonText = "Complete",
  nextDisabled,
  disableStepIndicators = false,
  className = "",
}: StepperProps) {
  const [currentStep, setCurrentStep] = useState(initialStep);
  const [direction, setDirection] = useState(0);
  const steps = Children.toArray(children);
  const total = steps.length;
  const isCompleted = currentStep > total;
  const isLast = currentStep === total;

  const update = (n: number) => {
    setCurrentStep(n);
    if (n > total) onFinalStepCompleted();
    else onStepChange(n);
  };
  const jump = (n: number) => {
    if (n > currentStep && nextDisabled?.(currentStep)) return;
    setDirection(n > currentStep ? 1 : -1);
    update(n);
  };

  return (
    <div className={`flex w-full flex-col items-center justify-center ${className}`}>
      <div className="mx-auto w-full max-w-lg overflow-hidden rounded-[2rem] border border-black/10 bg-white">
        <div className="flex w-full items-center p-6 pb-3 sm:p-8 sm:pb-4">
          {steps.map((_, i) => {
            const n = i + 1;
            return (
              <React.Fragment key={n}>
                <StepIndicator step={n} currentStep={currentStep} disabled={disableStepIndicators} onClick={jump} />
                {i < total - 1 && <StepConnector done={currentStep > n} />}
              </React.Fragment>
            );
          })}
        </div>

        <StepContent isCompleted={isCompleted} currentStep={currentStep} direction={direction}>
          {steps[currentStep - 1]}
        </StepContent>

        {!isCompleted && (
          <div className="px-6 pb-6 pt-4 sm:px-8 sm:pb-8">
            <div className={`flex items-center ${currentStep !== 1 ? "justify-between" : "justify-end"}`}>
              {currentStep !== 1 && (
                <button
                  type="button"
                  onClick={() => {
                    setDirection(-1);
                    update(currentStep - 1);
                  }}
                  className="text-sm font-medium text-neutral-500 transition-colors duration-500 hover:text-black"
                >
                  {backButtonText}
                </button>
              )}
              <button
                type="button"
                disabled={nextDisabled?.(currentStep)}
                onClick={() => {
                  setDirection(1);
                  update(currentStep + 1);
                }}
                className="inline-flex h-11 items-center justify-center rounded-full bg-black px-8 text-sm font-semibold tracking-tight text-white transition-all duration-500 hover:bg-gold hover:text-black active:scale-95 disabled:pointer-events-none disabled:opacity-30"
              >
                {isLast ? completeButtonText : nextButtonText}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function StepContent({
  isCompleted,
  currentStep,
  direction,
  children,
}: {
  isCompleted: boolean;
  currentStep: number;
  direction: number;
  children: ReactNode;
}) {
  const [h, setH] = useState(0);
  return (
    <motion.div
      style={{ position: "relative", overflow: "hidden" }}
      animate={{ height: isCompleted ? 0 : h || "auto" }}
      transition={{ type: "spring", damping: 25, stiffness: 200 }}
      className="px-6 sm:px-8"
    >
      <AnimatePresence initial={false} mode="wait" custom={direction}>
        {!isCompleted && (
          <Slide key={currentStep} direction={direction} onHeight={setH}>
            {children}
          </Slide>
        )}
      </AnimatePresence>
    </motion.div>
  );
}

const variants: Variants = {
  enter: (dir: number) => ({ x: dir >= 0 ? 20 : -20, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir >= 0 ? -20 : 20, opacity: 0 }),
};

function Slide({ children, direction, onHeight }: { children: ReactNode; direction: number; onHeight: (h: number) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!ref.current) return;
    onHeight(ref.current.offsetHeight);
    const ro = new ResizeObserver(() => ref.current && onHeight(ref.current.offsetHeight));
    ro.observe(ref.current);
    return () => ro.disconnect();
  }, [onHeight]);
  return (
    <motion.div
      ref={ref}
      custom={direction}
      variants={variants}
      initial="enter"
      animate="center"
      exit="exit"
      transition={{ x: { type: "spring", stiffness: 300, damping: 30 }, opacity: { duration: 0.2 } }}
      className="w-full"
    >
      {children}
    </motion.div>
  );
}

export function Step({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <div className="py-4">
      {title && <h2 className="headline mb-4 text-3xl text-black">{title}</h2>}
      <div className="leading-relaxed text-neutral-600">{children}</div>
    </div>
  );
}

function StepIndicator({
  step,
  currentStep,
  onClick,
  disabled,
}: {
  step: number;
  currentStep: number;
  onClick: (n: number) => void;
  disabled: boolean;
}) {
  const status = currentStep === step ? "active" : currentStep < step ? "inactive" : "complete";
  return (
    <motion.div
      onClick={() => !disabled && onClick(step)}
      className={`relative flex items-center justify-center ${disabled ? "" : "cursor-pointer"}`}
      animate={status}
    >
      <motion.div
        variants={{
          inactive: { backgroundColor: "#f5f5f5", color: "#737373", borderColor: "rgba(0,0,0,0.1)" },
          active: { backgroundColor: "#ffffff", color: "#000000", borderColor: "#000000" },
          complete: { backgroundColor: "#000000", color: "#ffe17c", borderColor: "#000000" },
        }}
        className="flex h-10 w-10 items-center justify-center rounded-full border font-semibold"
      >
        {status === "complete" ? <Check className="h-5 w-5" /> : <span className="text-sm">{step}</span>}
      </motion.div>
      {status === "active" && (
        <motion.div
          layoutId="stepper-glow"
          className="absolute -inset-1 rounded-full bg-gold/60 blur-sm"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        />
      )}
    </motion.div>
  );
}

function StepConnector({ done }: { done: boolean }) {
  return (
    <div className="relative mx-4 h-px flex-1 overflow-hidden bg-black/10">
      <motion.div
        className="absolute inset-0 origin-left bg-black"
        initial={{ scaleX: 0 }}
        animate={{ scaleX: done ? 1 : 0 }}
        transition={{ duration: 0.5, ease: [0.33, 1, 0.68, 1] }}
      />
    </div>
  );
}

export default AnimatedStepper;
