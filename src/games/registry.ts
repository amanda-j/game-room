import { Club, type LucideIcon } from "lucide-react";

export interface GameDefinition {
  id: string;
  title: string;
  description: string;
  players: string;
  status: "available" | "coming-soon";
  accent: string;
  icon: LucideIcon;
}

export const gameRegistry: GameDefinition[] = [
  {
    id: "three-thirteen",
    title: "Three Thirteen",
    description: "A classic card game where you build combinations, use wild cards, and try to finish with the lowest score.",
    players: "2 players",
    status: "available",
    accent: "sage",
    icon: Club,
  },
];
