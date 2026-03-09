import { Series } from "remotion";
import { Intro } from "./scenes/Intro";
import { PromptFlow } from "./scenes/PromptFlow";
import { ScoringReveal } from "./scenes/ScoringReveal";
import { DashboardGrowth } from "./scenes/DashboardGrowth";
import { CTA } from "./scenes/CTA";

// 30s total @ 30fps = 900 frames
// Each transition overlaps by 15 frames for crossfade
//
// Intro:        0–150   (150 frames, 5s)
// PromptFlow:   135–345 (210 frames, 7s, offset -15)
// Scoring:      330–570 (240 frames, 8s, offset -15)
// Growth:       555–765 (210 frames, 7s, offset -15)
// CTA:          750–900 (150 frames, 5s, offset -15)
//
// Total: 150 + 195 + 225 + 195 + 135 = 900 ✓

export const MeasurablyDemo: React.FC = () => {
  return (
    <Series>
      <Series.Sequence durationInFrames={150}>
        <Intro />
      </Series.Sequence>
      <Series.Sequence durationInFrames={210} offset={-15}>
        <PromptFlow />
      </Series.Sequence>
      <Series.Sequence durationInFrames={240} offset={-15}>
        <ScoringReveal />
      </Series.Sequence>
      <Series.Sequence durationInFrames={210} offset={-15}>
        <DashboardGrowth />
      </Series.Sequence>
      <Series.Sequence durationInFrames={150} offset={-15}>
        <CTA />
      </Series.Sequence>
    </Series>
  );
};
