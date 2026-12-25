import { showHiddenCharacters } from "../lib/knowledgeApproval";
import {
  describeToolArgs,
  type ToolConsent,
  type ToolQuestion,
} from "../lib/toolQuestion";
import { ConfirmModal } from "./ConfirmModal";

type Props = {
  question: ToolQuestion;
  onAnswer: (consent: ToolConsent) => void;
};

export function ToolQuestionModal({ question, onAnswer }: Props) {
  return (
    <ConfirmModal
      title="Let your agent do this?"
      confirmLabel="Allow once"
      safe
      alternative={{
        label: "Allow for this answer",
        onChoose: () => onAnswer("answer"),
      }}
      onConfirm={() => onAnswer("once")}
      onCancel={() => onAnswer("no")}
      extra={<pre className="tool-question__args">{describeToolArgs(question.args)}</pre>}
    >
      <strong>{showHiddenCharacters(question.agent)}</strong> wants to use{" "}
      <strong>{showHiddenCharacters(question.tool)}</strong> on{" "}
      <strong>{showHiddenCharacters(question.server)}</strong>.
    </ConfirmModal>
  );
}
