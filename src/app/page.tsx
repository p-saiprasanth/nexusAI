import { FounderSection, Nav, PinnedStage } from "@/components/landing/client";
import {
  Bento,
  Explore,
  FinalCta,
  Footer,
  Hero,
  HowItWorks,
  Marquee,
  Modules,
  ProblemSolution,
  Statement,
} from "@/components/landing/sections";

export default function HomePage() {
  return (
    <main>
      <Nav />
      <Hero />
      <Marquee />
      <Statement />
      <ProblemSolution />
      <PinnedStage />
      <Bento />
      <HowItWorks />
      <Modules />
      <Explore />
      <FounderSection />
      <FinalCta />
      <Footer />
    </main>
  );
}
