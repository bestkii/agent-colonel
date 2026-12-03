import { readHub } from "../readers/hub-reader.js";
import { validateHubTasks } from "../../../shared/src/engine/validate-hub.js";
import { dateNow } from "../runtime.js";

export async function validate(root: string, print: (line: string) => void = console.log) {
  const store = await readHub(root, dateNow());
  const issues = [
    ...store.errors.map((issue) => issue.scope + ": " + issue.message),
    ...validateHubTasks(store.hubTasks ?? []),
  ];
  for (const issue of issues) print(issue);
  if (issues.length) return 1;
  print("Hub validation passed.");
  return 0;
}
