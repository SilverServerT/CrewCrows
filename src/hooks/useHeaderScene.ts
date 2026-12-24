import { useEffect, useState } from "react";
import christmas from "../assets/brand/header/christmas.webp";
import dawn from "../assets/brand/header/dawn.webp";
import day from "../assets/brand/header/day.webp";
import evening from "../assets/brand/header/evening.webp";
import night from "../assets/brand/header/night.webp";
import sunrise from "../assets/brand/header/sunrise.webp";
import { headerScene, type HeaderScene } from "../lib/headerScene";

const PICTURES: Record<HeaderScene, string> = {
  christmas,
  dawn,
  day,
  evening,
  night,
  sunrise,
};
const CHECK_MS = 60_000;

/** The picture for this time of day; follows the clock while the app is open. */
export function useHeaderScene(): { scene: HeaderScene; picture: string } {
  const [scene, setScene] = useState(() => headerScene(new Date()));
  useEffect(() => {
    const timer = window.setInterval(
      () => setScene(headerScene(new Date())),
      CHECK_MS,
    );
    return () => window.clearInterval(timer);
  }, []);
  return { scene, picture: PICTURES[scene] };
}
