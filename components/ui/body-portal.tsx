"use client";

import type { ReactNode } from "react";
import { createPortal } from "react-dom";

/**
 * Renders children into document.body.
 * Full-screen dialogs use `position: fixed`, which breaks inside a transformed ancestor
 * (such as the zoomable node canvas on the create page), so they mount at the body instead.
 * Only use it for UI that opens after a user action (never during server rendering).
 */
export function BodyPortal({ children }: { children: ReactNode }) {
  return typeof document === "undefined" ? null : createPortal(children, document.body);
}
