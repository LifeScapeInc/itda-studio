"use client";

import { ReactNode } from "react";
import styled from "styled-components";

const GroupHeading = styled.header`
  display: flex;
  flex-direction: column;
  gap: var(--space-3xs);

  p {
    color: var(--color-label-studio-comment);
    line-height: 1.5;
  }
`;

export function AccountHeader({
    children, id
  }: {
    children: ReactNode;
    id?: string;
  }) {
  return (
    <GroupHeading>
      <h2 id={id}>{children}</h2>
    </GroupHeading>
  );
}
