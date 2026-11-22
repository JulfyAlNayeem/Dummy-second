import React from "react";
import CorruptionSettings from "./CorruptionSettings";

type Props = {
  conversationId: string;
  socketRef: any;
  currentUserId: string;
  otherUserId?: string;
  currentUserName: string;
  otherParticipantName: string;
};

const V1Encryption = ({
  conversationId,
  currentUserId,
  otherUserId,
  currentUserName,
  otherParticipantName,
}: Props): JSX.Element => (
  <CorruptionSettings
    conversationId={conversationId}
    currentUserId={currentUserId}
    otherUserId={otherUserId}
    currentUserName={currentUserName}
    otherParticipantName={otherParticipantName}
  />
);

export default V1Encryption;
