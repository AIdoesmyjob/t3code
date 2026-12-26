import { memo } from "react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { T, useGT } from "gt-react";
import { SquareIcon, Volume2Icon } from "lucide-react";
import { Button } from "~/components/ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import type { ChatMessage } from "~/types";
import { readAloudController, useReadAloudState, useThreadVoiceSpeechOutput } from "./readAloud";

export const AssistantSpeakButton = memo(function AssistantSpeakButton({
  environmentId,
  message,
}: {
  readonly environmentId: EnvironmentId;
  readonly message: ChatMessage;
}) {
  const gt = useGT();
  const prepared = useThreadVoiceSpeechOutput(environmentId);
  const speech = useReadAloudState();

  if (!prepared || message.streaming || !message.text.trim()) {
    return null;
  }

  const isThisSpeaking = speech.status !== "idle" && speech.speakingMessageId === message.id;

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => {
              if (isThisSpeaking) {
                readAloudController.stop();
                return;
              }
              readAloudController.primePlayback();
              void readAloudController.speak({
                prepared,
                text: message.text,
                messageId: message.id,
                mode: "full",
              });
            }}
            aria-label={isThisSpeaking ? gt`Stop reading aloud` : gt`Read aloud`}
          />
        }
      >
        {isThisSpeaking ? (
          <SquareIcon className="size-3 fill-current text-primary" />
        ) : (
          <Volume2Icon className="size-3" />
        )}
      </TooltipTrigger>
      <TooltipPopup side="top">{isThisSpeaking ? <T>Stop</T> : <T>Read aloud</T>}</TooltipPopup>
    </Tooltip>
  );
});
