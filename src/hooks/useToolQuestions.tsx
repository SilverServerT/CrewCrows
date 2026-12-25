import { useEffect, useState, useSyncExternalStore } from "react";
import { ToolQuestionModal } from "../components/ToolQuestionModal";
import { createToolQuestions } from "../lib/toolQuestion";

/** The open question for this crew's shell; leaving the crew answers no. */
export function useToolQuestions() {
  const [questions] = useState(createToolQuestions);
  const question = useSyncExternalStore(
    questions.subscribe,
    questions.current,
    questions.current,
  );
  useEffect(() => {
    questions.reopen();
    return () => questions.close();
  }, [questions]);
  const dialog = question ? (
    <ToolQuestionModal question={question} onAnswer={questions.answer} />
  ) : null;
  return { ask: questions.ask, dialog };
}
