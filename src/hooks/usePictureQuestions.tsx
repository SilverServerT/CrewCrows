import { useEffect, useState, useSyncExternalStore } from "react";
import { PictureCostModal } from "../components/PictureCostModal";
import { createPictureQuestions } from "../lib/pictureQuestion";

/** The open question for this crew's shell; leaving the crew answers no. */
export function usePictureQuestions() {
  const [questions] = useState(createPictureQuestions);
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
    <PictureCostModal
      key={`${question.botName} ${question.model}`}
      botName={question.botName}
      model={question.model}
      cost={question.cost}
      onConfirm={(alwaysOk) => questions.answer(true, alwaysOk)}
      onCancel={() => questions.answer(false, false)}
    />
  ) : null;
  return { ask: questions.ask, dialog };
}
