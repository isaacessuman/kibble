import { Nav } from "@/components/kibble";
import { PredictClient } from "./predict-client";

export const metadata = { title: "Predict · Kibble Odds", description: "Today’s questions: featured riddle duels, the riddle of the day and Sunday’s champion. A right share pays 1 NEAR, and you can sell any time before the market closes." };

export default function Predict() {
  return (
    <>
      <Nav active="Predict" />
      <main className="ko-page"><PredictClient /></main>
    </>
  );
}
