// src/components/QrScanner.tsx
import { useEffect, useRef } from "react";
import { BrowserQRCodeReader, IScannerControls } from "@zxing/browser";

type Props = {
  onResult: (text: string) => void;
  onError?: (err: unknown) => void;
  active?: boolean; // si es false, no renderiza y apaga cámara
};

export default function QrScanner({ onResult, onError, active = true }: Props) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const controlsRef = useRef<IScannerControls | null>(null);

  // Encender / apagar según active
  useEffect(() => {
    if (!active) {
      stopScanning();
      return;
    }
    startScanning();
    return () => stopScanning();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Apagar al ocultar pestaña (ahorra batería)
  useEffect(() => {
    const onVis = () => {
      if (document.hidden) stopScanning();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);

  async function startScanning() {
    try {
      stopScanning(); // por si acaso
      const reader = new BrowserQRCodeReader();
      const video = videoRef.current!;
      // undefined = auto; trata de usar cámara trasera en móviles
      const controls = await reader.decodeFromVideoDevice(
        undefined,
        video,
        (result, err) => {
          if (result) {
            onResult(result.getText());
            // Detenemos tras primer resultado (evita lecturas duplicadas)
            stopScanning();
          } else if (err && onError) {
            // Errores de decodificación son normales entre frames; no spameamos
            // onError(err);
          }
        }
      );
      controlsRef.current = controls;
    } catch (e) {
      if (onError) onError(e);
      console.warn("QR start error:", e);
    }
  }

  function stopScanning() {
    try {
      controlsRef.current?.stop();
      controlsRef.current = null;
      const video = videoRef.current;
      const stream = video?.srcObject as MediaStream | null;
      if (stream) {
        stream.getTracks().forEach((t) => t.stop());
        if (video) {
          video.srcObject = null;
          video.removeAttribute("srcObject" as any);
        }
      }
    } catch (e) {
      // noop
    }
  }

  if (!active) return null;

  return (
    <div style={{ width: "100%", maxWidth: 440, borderRadius: 12, overflow: "hidden" }}>
      <video
        ref={videoRef}
        autoPlay
        playsInline
        muted
        style={{
          width: "100%",
          display: "block",
          background: "#000",
          aspectRatio: "16 / 9",
        }}
      />
    </div>
  );
}
