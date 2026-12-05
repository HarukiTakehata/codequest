import { useEffect, useRef } from "react";

/** How far outside the card the pointer starts pressing it down, in CSS pixels. */
const APPROACH_RADIUS = 220;
/** Maximum tilt toward the pointer, in degrees. */
const MAX_TILT = 9;
/** Maximum downward push at the closest point, in CSS pixels. */
const MAX_PRESS = 12;
/** Maximum scale reduction at the closest point. */
const MAX_SHRINK = 0.02;

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Decorative hero terminal. The card tilts toward a nearby fine pointer and sinks slightly, as if
 * the cursor is pressing it down; it returns to its resting 2deg pose once the pointer moves away.
 */
export function HeroCodeCard() {
  const frameRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const frame = frameRef.current;
    const card = cardRef.current;
    if (!frame || !card || typeof window.matchMedia !== "function") return;
    if (!window.matchMedia("(pointer: fine)").matches) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    let animationFrame = 0;
    let pointerX = 0;
    let pointerY = 0;
    let hasPointer = false;

    const reset = () => {
      card.classList.remove("is-tracking");
      card.style.removeProperty("--hero-rx");
      card.style.removeProperty("--hero-ry");
      card.style.removeProperty("--hero-press");
      card.style.removeProperty("--hero-scale");
    };

    const render = () => {
      animationFrame = 0;
      const rect = frame.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const halfWidth = rect.width / 2;
      const halfHeight = rect.height / 2;
      const dx = pointerX - (rect.left + halfWidth);
      const dy = pointerY - (rect.top + halfHeight);
      const limit = Math.max(halfWidth, halfHeight) + APPROACH_RADIUS;
      const proximity = clamp(1 - Math.hypot(dx, dy) / limit, 0, 1);
      if (proximity < 0.01) {
        reset();
        return;
      }
      // Ease in so the first few pixels of approach stay subtle and the closest point presses firmly.
      const strength = proximity * proximity;
      const tiltX = -clamp(dy / halfHeight, -1, 1) * MAX_TILT * proximity;
      const tiltY = clamp(dx / halfWidth, -1, 1) * MAX_TILT * proximity;
      card.classList.add("is-tracking");
      card.style.setProperty("--hero-rx", `${tiltX.toFixed(2)}deg`);
      card.style.setProperty("--hero-ry", `${tiltY.toFixed(2)}deg`);
      card.style.setProperty("--hero-press", `${(strength * MAX_PRESS).toFixed(2)}px`);
      card.style.setProperty("--hero-scale", (1 - strength * MAX_SHRINK).toFixed(4));
    };

    const schedule = () => {
      if (!animationFrame) animationFrame = window.requestAnimationFrame(render);
    };

    const onPointerMove = (event: PointerEvent) => {
      if (event.pointerType === "touch") return;
      hasPointer = true;
      pointerX = event.clientX;
      pointerY = event.clientY;
      schedule();
    };

    // Scrolling or resizing moves the card under a stationary pointer, so recompute the distance.
    const onViewportChange = () => {
      if (hasPointer) schedule();
    };

    const onPointerLeave = () => {
      hasPointer = false;
      if (animationFrame) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      reset();
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("scroll", onViewportChange, { passive: true });
    window.addEventListener("resize", onViewportChange);
    window.addEventListener("blur", onPointerLeave);
    document.addEventListener("pointerleave", onPointerLeave);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("scroll", onViewportChange);
      window.removeEventListener("resize", onViewportChange);
      window.removeEventListener("blur", onPointerLeave);
      document.removeEventListener("pointerleave", onPointerLeave);
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      reset();
    };
  }, []);

  return (
    <div ref={frameRef} className="hero-code-frame">
      <div ref={cardRef} className="hero-code-card" aria-hidden="true">
        <div className="hero-code-dots"><i /><i /><i /></div>
        <code><span>const</span> journey = <em>"start"</em>;</code>
        <code><span>while</span> (curious) &#123;</code>
        <code>&nbsp;&nbsp;learn(<b>build</b>(idea));</code>
        <code>&#125;</code>
      </div>
    </div>
  );
}
