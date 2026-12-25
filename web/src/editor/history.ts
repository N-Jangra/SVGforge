export interface RemovedNodeRecord {
  el: SVGElement;
  parent: Node;
  nextSibling: ChildNode | null;
}

export interface EditorCommand {
  readonly label: string;
  readonly count: number;
  execute(): void;
  undo(): void;
}

export class RemoveNodesCommand implements EditorCommand {
  readonly label: string;
  readonly count: number;
  private records: RemovedNodeRecord[] = [];

  constructor(elements: SVGElement[], label = "Remove shapes") {
    this.label = label;
    this.count = elements.length;
    this.records = elements
      .filter((el) => el.parentNode !== null)
      .map((el) => ({
        el,
        parent: el.parentNode!,
        nextSibling: el.nextSibling,
      }));
  }

  execute(): void {
    for (const rec of this.records) {
      rec.el.remove();
    }
  }

  undo(): void {
    for (let i = this.records.length - 1; i >= 0; i--) {
      const { el, parent, nextSibling } = this.records[i];
      if (nextSibling && nextSibling.parentNode === parent) {
        parent.insertBefore(el, nextSibling);
      } else {
        parent.appendChild(el);
      }
    }
  }
}

/** Sets attributes on many elements as one undo step; null removes one. */
export class AttributeCommand implements EditorCommand {
  readonly label = "Change shapes";
  readonly count: number;
  private previous: (string | null)[];

  constructor(private changes: { el: SVGElement; name: string; value: string | null }[]) {
    this.count = changes.length;
    this.previous = changes.map((c) => c.el.getAttribute(c.name));
  }

  execute(): void {
    this.changes.forEach((c) => set(c.el, c.name, c.value));
  }

  undo(): void {
    for (let i = this.changes.length - 1; i >= 0; i--)
      set(this.changes[i].el, this.changes[i].name, this.previous[i]);
  }
}

function set(el: SVGElement, name: string, value: string | null) {
  if (value === null) el.removeAttribute(name);
  else el.setAttribute(name, value);
}

export class CompositeCommand implements EditorCommand {
  readonly label = "Reapply edits";
  readonly count: number;

  constructor(private commands: EditorCommand[]) {
    this.count = commands.reduce((n, c) => n + c.count, 0);
  }

  execute(): void {
    this.commands.forEach((c) => c.execute());
  }

  undo(): void {
    for (let i = this.commands.length - 1; i >= 0; i--) this.commands[i].undo();
  }
}

export class CommandHistory {
  private undoStack: EditorCommand[] = [];
  private redoStack: EditorCommand[] = [];
  private readonly maxDepth: number;

  constructor(maxDepth = 100) {
    this.maxDepth = maxDepth;
  }

  pushAndExecute(cmd: EditorCommand): void {
    if (cmd.count === 0) return;
    cmd.execute();
    this.undoStack.push(cmd);
    if (this.undoStack.length > this.maxDepth) {
      this.undoStack.shift();
    }
    this.redoStack.length = 0;
  }

  undo(): EditorCommand | null {
    const cmd = this.undoStack.pop() ?? null;
    if (cmd) {
      cmd.undo();
      this.redoStack.push(cmd);
    }
    return cmd;
  }

  redo(): EditorCommand | null {
    const cmd = this.redoStack.pop() ?? null;
    if (cmd) {
      cmd.execute();
      this.undoStack.push(cmd);
    }
    return cmd;
  }

  clear(): void {
    this.undoStack.length = 0;
    this.redoStack.length = 0;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }
}
