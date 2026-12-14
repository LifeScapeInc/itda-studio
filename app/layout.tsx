import type { Metadata } from "next";
import { CloudSyncStatus } from "@/components/cloud-sync-status";
import { ProjectStoreHydration } from "@/components/projects/project-store-hydration";
import { StyledComponentsRegistry } from "@/system/styles/styled-components-registry";
import "./globals.css";
export const metadata: Metadata = {
  title: "ITDA Studio",
  description: "ITDA 관리자 고객 의뢰 케이스 가져오기"
};
export default function RootLayout({
  children
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `
              (function () {
                try {
                  var theme = localStorage.getItem('itda-studio-v2.1:theme');
                  // Dark is the default; only an explicit choice of light turns it off.
                  document.documentElement.classList.toggle('dark', theme !== 'light');
                  document.documentElement.classList.toggle('light', theme === 'light');
                } catch (error) {}
              })();
            `,
          }}
        />
      </head>
      <body>
        <StyledComponentsRegistry>
          <ProjectStoreHydration />
          <CloudSyncStatus />
          {children}
        </StyledComponentsRegistry>
      </body>
    </html>
  );
}
