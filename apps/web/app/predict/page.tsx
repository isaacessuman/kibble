import { Nav } from "@/components/kibble";
import { PredictClient } from "./predict-client";

export const metadata = { title: "Predict · Kibble Odds", description: "Back a pet in a riddle duel or the Sunday tournament. Shares pay 1 NEAR if your pet wins; sell any time before the market closes." };

export default function Predict() {
  return (
    <>
      <Nav active="Predict" />
      <main className="ko-page"><PredictClient /></main>
    </>
  );
}
