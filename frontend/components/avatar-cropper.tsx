"use client";

import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import authStyles from "./lab-auth.module.css";
import styles from "./settings.module.css";

const clamp = (value: number) => Math.min(100, Math.max(0, value));

export function AvatarCropper({ image, onApply, onCancel }: {
  image: HTMLCanvasElement; onApply: (image: string) => void; onCancel: () => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLParagraphElement>(null);
  const drag = useRef<{ x: number; y: number; horizontal: number; vertical: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [horizontal, setHorizontal] = useState(50);
  const [vertical, setVertical] = useState(50);
  const [fit, setFit] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const heading = title.current;
    if (!heading) return;
    heading.focus({ preventScroll: true });
    const header = document.querySelector(".site-header");
    const reveal = () => {
      const top = heading.getBoundingClientRect().top - (header?.getBoundingClientRect().bottom ?? 0) - 20;
      window.scrollBy({ top, behavior: "instant" });
    };
    reveal();
    // The account menu can finish loading after the editor and add a row.
    if (!header) return;
    const observer = new ResizeObserver(() => {
      const rect = heading.getBoundingClientRect();
      if (document.activeElement === heading && rect.bottom > 0 && rect.top < header.getBoundingClientRect().bottom) {
        reveal();
      }
    });
    observer.observe(header);
    return () => observer.disconnect();
  }, [image]);

  useEffect(() => {
    if (error) alert.current?.scrollIntoView({ block: "center" });
  }, [error]);

  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context || !canvas.current) return;
    const size = canvas.current.width;
    const width = image.width;
    const height = image.height;
    context.clearRect(0, 0, size, size);
    if (fit) {
      // The complete rectangle fits inside the circular avatar without distortion.
      const scale = size / Math.hypot(width, height);
      context.drawImage(image, (size - width * scale) / 2, (size - height * scale) / 2, width * scale, height * scale);
    } else {
      const side = Math.min(width, height) / zoom;
      context.drawImage(image, (width - side) * horizontal / 100,
        (height - side) * vertical / 100, side, side, 0, 0, size, size);
    }
  }, [image, zoom, horizontal, vertical, fit]);

  function move(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current || fit) return;
    const side = Math.min(image.width, image.height) / zoom;
    const scale = side / event.currentTarget.getBoundingClientRect().width;
    const width = image.width - side;
    const height = image.height - side;
    if (width > 0) setHorizontal(clamp(drag.current.horizontal - (event.clientX - drag.current.x) * scale / width * 100));
    if (height > 0) setVertical(clamp(drag.current.vertical - (event.clientY - drag.current.y) * scale / height * 100));
  }

  return <section className={styles.cropper} aria-labelledby="avatar-editor-title">
    <div><h3 ref={title} tabIndex={-1} id="avatar-editor-title">Adjust your photo</h3>
      <p className={authStyles.hint}>Keep the original proportions. Drag the photo or use the controls to frame your avatar.</p>
    </div>
    {error && <p ref={alert} className={authStyles.notice + " " + authStyles.error} role="alert">{error}</p>}
    <canvas ref={canvas} width={320} height={320} role="img" aria-label="Avatar crop preview"
      className={styles.cropPreview} onPointerDown={(event) => {
        if (event.button !== 0 || fit) return;
        drag.current = { x: event.clientX, y: event.clientY, horizontal, vertical };
        event.currentTarget.setPointerCapture(event.pointerId);
      }} onPointerMove={move} onPointerUp={() => { drag.current = null; }}
      onPointerCancel={() => { drag.current = null; }} onLostPointerCapture={() => { drag.current = null; }} />
    <div className={styles.photoChoices} role="group" aria-label="Photo framing">
      <button type="button" className={authStyles.secondaryButton} aria-pressed={!fit} onClick={() => setFit(false)}>Crop photo</button>
      <button type="button" className={authStyles.secondaryButton} aria-pressed={fit} onClick={() => setFit(true)}>Fit whole photo</button>
    </div>
    <div className={styles.cropControls}>
      <label>Zoom <span>{zoom.toFixed(2)}×</span>
        <input type="range" aria-label="Photo zoom" min={1} max={4} step={0.01} value={zoom}
          disabled={fit} onChange={(event) => setZoom(Number(event.target.value))} />
      </label>
      <label>Horizontal position
        <input type="range" aria-label="Horizontal position" min={0} max={100} value={horizontal}
          disabled={fit} onChange={(event) => setHorizontal(Number(event.target.value))} />
      </label>
      <label>Vertical position
        <input type="range" aria-label="Vertical position" min={0} max={100} value={vertical}
          disabled={fit} onChange={(event) => setVertical(Number(event.target.value))} />
      </label>
    </div>
    <div className={styles.photoChoices}>
      <button type="button" className={authStyles.primaryButton} disabled={Boolean(error)}
        onClick={() => {
          try {
            const preview = canvas.current;
            if (!preview?.getContext("2d")) throw new Error("Canvas unavailable");
            const png = preview.toDataURL("image/png");
            if (!png.startsWith("data:image/png;base64,")) throw new Error("Empty image");
            onApply(png);
          } catch { setError("Could not prepare this photo. Choose another image."); }
        }}>Use photo</button>
      <button type="button" className={authStyles.secondaryButton} onClick={onCancel}>Cancel crop</button>
    </div>
  </section>;
}
