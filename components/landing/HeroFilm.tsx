"use client";

import { useEffect, useRef, useState } from "react";
import styles from "./TonightHero.module.css";

/**
 * The dancing clip behind the first screen. The still picture is always there; the video is added after the page
 * has loaded, and not at all for people with reduced motion or data saver on. It stops when it's off screen.
 * To change the clip: replace public/video/hero-dance.mp4 (720x1126, no sound, under 2 MB, ends where it starts)
 * and public/images/landing/hero-dance.webp (its first frame). Everyone in it who didn't agree to be on this page
 * must stay blurred beyond recognition.
 */
export default function HeroFilm() {
  const video = useRef<HTMLVideoElement>(null);
  const [load, setLoad] = useState(false);
  const [ready, setReady] = useState(false);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData;
    if (saveData || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => setLoad(true), 300);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const el = video.current;
    if (!load || !el) return;
    el.muted = true; // React doesn't write the attribute, and phones only autoplay muted video
    if (paused) {
      el.pause();
      return;
    }
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) void el.play().catch(() => {});
      else el.pause();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [load, paused]);

  return (
    <div className={styles.film}>
      {/* eslint-disable-next-line @next/next/no-img-element -- first thing on screen, already the right size */}
      <img src="/images/landing/hero-dance.webp" alt="" width={720} height={1126} fetchPriority="high" />
      {load ? (
        <video
          ref={video}
          src="/video/hero-dance.mp4"
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden="true"
          data-ready={ready}
          onPlaying={() => setReady(true)}
        />
      ) : null}
      {ready ? (
        <button type="button" className={styles.pause} onClick={() => setPaused((value) => !value)} aria-label={paused ? "Play video" : "Pause video"}>
          <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d={paused ? "M8 5.5v13l11-6.5z" : "M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"} />
          </svg>
        </button>
      ) : null}
    </div>
  );
}
