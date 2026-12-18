export function errorMessage(reason: unknown): string {
  const message = reason instanceof Error
    ? reason.message
    : typeof reason === "object" && reason !== null && "message" in reason && typeof reason.message === "string"
      ? reason.message
      : typeof reason === "string"
        ? reason
        : "";

  if (message === "This game has already started.") {
    return "This game has already started. Rejoin using the browser profile that joined before the game began; new players cannot join an active game.";
  }
  return message || "Something went wrong. Please try again.";
}
