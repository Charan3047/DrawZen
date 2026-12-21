import { request } from "./collaboration.js?v=live3";

const byId = (id) => document.getElementById(id);

export function initExplainer(selectedIds, createBoardImage, addWrittenLesson) {
  const form = byId("explainForm");
  const question = byId("explainQuestion");
  const submit = byId("explainSubmit");
  const writeTopic = byId("writeTopic");
  const addToBoard = byId("addToBoard");
  const output = byId("explainOutput");
  const editable = byId("workspace").dataset.editable === "true";
  const addLessonLabel = addToBoard.textContent;
  let preview = null;
  writeTopic.disabled = !editable;

  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    preview = null;
    addToBoard.hidden = true;
    const objectIds = selectedIds();
    submit.disabled = true;
    writeTopic.disabled = true;
    output.hidden = false;
    output.dataset.state = "loading";
    output.textContent = "Thinking…";

    try {
      const boardImage = await createBoardImage(objectIds);
      const result = await request("/explain", "POST", {
        scope: objectIds.length ? "selection" : "board",
        objectIds,
        question: question.value,
        boardImage,
      });
      output.dataset.state = "success";
      output.textContent = result.explanation;
    } catch (error) {
      output.dataset.state = "error";
      output.textContent = error.message || "The explanation could not be generated.";
    } finally {
      submit.disabled = false;
      writeTopic.disabled = !editable;
    }
  });

  writeTopic.addEventListener("click", async () => {
    const topic = question.value.trim();
    if (!topic) {
      output.hidden = false;
      output.dataset.state = "error";
      output.textContent = "Enter a topic to explain and add to the board.";
      return;
    }
    if (topic.length > 300) {
      output.hidden = false;
      output.dataset.state = "error";
      output.textContent = "Keep the topic under 300 characters.";
      return;
    }

    preview = null;
    addToBoard.hidden = true;
    submit.disabled = true;
    writeTopic.disabled = true;
    output.hidden = false;
    output.dataset.state = "loading";
    output.textContent = "Analyzing your prompt…";

    try {
      const result = await request("/write", "POST", { topic });
      if (result.intent === "drawing") {
        if (!Array.isArray(result.drawings) || !result.drawings.length) {
          throw new Error("The AI did not return any drawing commands.");
        }
        preview = { topic, result };
        output.dataset.state = "success";
        output.textContent = result.explanation;
        addToBoard.textContent = "Draw on board";
      } else if (result.intent === "lesson") {
        const nodes = result.diagram.nodes;
        const steps = result.diagram.links.map((link) => {
          const relation = link.label ? ` — ${link.label} — ` : " → ";
          return `${nodes[link.from]}${relation}${nodes[link.to]}`;
        });
        preview = { topic, result };
        output.dataset.state = "success";
        output.textContent = `${result.explanation}\n\nKey ideas:\n${result.keyPoints
          .map((point) => `- ${point}`)
          .join("\n")}\n\nDiagram:\n${steps.join("\n")}`;
        addToBoard.textContent = addLessonLabel;
      } else {
        throw new Error("The AI could not determine whether to draw or explain that prompt.");
      }
      addToBoard.hidden = false;
    } catch (error) {
      output.dataset.state = "error";
      output.textContent = error.message || "The topic explanation could not be generated.";
    } finally {
      submit.disabled = false;
      writeTopic.disabled = !editable;
    }
  });

  addToBoard.addEventListener("click", () => {
    if (!preview) return;
    try {
      const wasDrawing = preview.result.intent === "drawing";
      addWrittenLesson(preview.topic, preview.result);
      preview = null;
      addToBoard.hidden = true;
      output.dataset.state = "success";
      output.textContent = wasDrawing
        ? "Drawing added to the board; saving for collaborators…"
        : "Added the illustrated explanation; saving for collaborators…";
    } catch (error) {
      output.dataset.state = "error";
      output.textContent = error.message || "The explanation could not be added to the board.";
    }
  });
}
