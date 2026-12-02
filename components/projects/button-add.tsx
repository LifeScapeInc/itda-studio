"use client";

import { Plus } from "lucide-react";
import { PrimaryIconButton } from "@/components/ui/primary-icon-button";

/** Header action matching the import page's "프로젝트 생성" button. */
export function ButtonAdd({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <PrimaryIconButton
      className="type-xsmall-body"
      type="button"
      icon={Plus}
      iconSize={17}
      height={32}
      disabled={disabled}
      onClick={onClick}
    >
      프로젝트 추가
    </PrimaryIconButton>
  );
}
