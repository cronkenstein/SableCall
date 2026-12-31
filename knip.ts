/*
Copyright 2025 New Vector Ltd.

SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Element-Commercial
Please see LICENSE in the repository root for full details.
*/

import { type KnipConfig } from "knip";

export default {
  vite: {
    config: [
      "vite.config.ts",
      "vite-embedded.config.ts",
      "vite-sdk.config.ts",
      "vite-sdk-dev.config.ts",
      "vite-widget-rtc-sdk.config.ts",
      "vite-widget-rtc-sdk-dev.config.ts",
      "vite-component.config.ts",
      "vite-component-dev.config.ts",
    ],
  },
  entry: ["src/main.tsx", "eslint/index.js", "i18next.config.ts"],
  ignoreBinaries: [
    // This is deprecated, so Knip doesn't actually recognize it as a globally
    // installed binary. TODO We should switch to Compose v2:
    // https://docs.docker.com/compose/migrate/
    "docker-compose",
    // This is a shell built-in.
    "printf",
  ],
  ignoreFiles: [
    "scripts/.pnpmfile.cjs",
    "scripts/native-screenshare/*.mjs",
    // Deliberately added prior to any component or business logic
    // implementation
    "src/state/ServiceInterruptionsViewModel.ts",
    // Committed build output, not source
    "dist/**",
    "embedded/web/dist/**",
    // Staged for the SDK port: the Linux app-audio manager moved out of
    // the app's import graph with the v0.30.0 merge and is not re-wired
    // yet (the macOS native screen share manager is back in the graph)
    "src/nativeShare/AppAudioShare.ts",
  ],
  ignoreDependencies: [
    // Used in CSS
    "normalize.css",
    // Used for its global type declarations
    "@types/grecaptcha",
    "@types/sdp-transform",
    // Used by oxlint
    "eslint-plugin-element-call",
    "eslint-plugin-storybook",
  ],
  // Exports tagged `@knip-keep` in JSDoc are exempt from the unused-exports
  // report; the tag says why, next to the export
  tags: ["knip-keep"],
  ignoreExportsUsedInFile: true,
} satisfies KnipConfig;
