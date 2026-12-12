"use client";

import React from "react";
import { Minus, Plus } from "lucide-react";

export interface MiniMapNodePoint {
  id: string;
  x: number;
  y: number;
  color: string;
}

export interface MiniMapProps {
  zoom: number;
  onZoomChange: (nextZoom: number) => void;
  panX: number;
  panY: number;
  nodes: MiniMapNodePoint[];
  canvasWidth?: number;
  canvasHeight?: number;
}

export const MiniMap: React.FC<MiniMapProps> = ({
  zoom,
  onZoomChange,
  panX,
  panY,
  nodes,
  canvasWidth = 1040,
  canvasHeight = 560,
}) => {
  const w = 168;
  const h = 116;
  const mapHeight = 84;
  const scaleX = w / canvasWidth;
  const scaleY = mapHeight / canvasHeight;

  const vpWidth = Math.min(w - 8, (w / zoom));
  const vpHeight = Math.min(mapHeight - 8, (mapHeight / zoom));
  const vpLeft = Math.max(2, Math.min(w - vpWidth - 2, (w - vpWidth) / 2 - panX * scaleX * 0.5));
  const vpTop = Math.max(2, Math.min(mapHeight - vpHeight - 2, (mapHeight - vpHeight) / 2 - panY * scaleY * 0.5));

  return (
    <div
      className="rounded-2xl overflow-hidden cs-glass-elevated flex flex-col justify-between select-none"
      style={{ width: w, height: h }}
      aria-label="Graph navigation minimap"
    >
      <div className="relative w-full" style={{ height: mapHeight }}>
        <svg width={w} height={mapHeight} className="block">
          {nodes.map((n) => (
            <circle
              key={n.id}
              cx={Math.max(6, Math.min(w - 6, n.x * scaleX))}
              cy={Math.max(6, Math.min(mapHeight - 6, n.y * scaleY))}
              r={3.2}
              fill={n.color}
            />
          ))}
          <rect
            x={vpLeft}
            y={vpTop}
            width={vpWidth}
            height={vpHeight}
            rx={4}
            fill="rgba(47, 91, 255, 0.12)"
            stroke="var(--cs-accent)"
            strokeWidth={1.5}
          />
        </svg>
      </div>

      <div
        className="h-8 px-2 flex items-center justify-between border-t text-[11px]"
        style={{ borderColor: "var(--cs-border-subtle)" }}
      >
        <button
          type="button"
          onClick={() => onZoomChange(Math.max(0.55, Number((zoom - 0.15).toFixed(2))))}
          aria-label="Zoom out"
          className="p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          style={{ color: "var(--cs-text-secondary)" }}
        >
          <Minus className="w-3 h-3" />
        </button>

        <button
          type="button"
          onClick={() => onZoomChange(1)}
          aria-label="Reset zoom to 100%"
          className="font-mono font-semibold text-[10px] tabular-nums hover:underline cursor-pointer"
          style={{ color: "var(--cs-text-primary)" }}
        >
          {Math.round(zoom * 100)}%
        </button>

        <button
          type="button"
          onClick={() => onZoomChange(Math.min(1.8, Number((zoom + 0.15).toFixed(2))))}
          aria-label="Zoom in"
          className="p-1 rounded-full hover:bg-black/5 dark:hover:bg-white/10 cursor-pointer"
          style={{ color: "var(--cs-text-secondary)" }}
        >
          <Plus className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
};
