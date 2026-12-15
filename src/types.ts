export interface WorkspaceTarget {
  readonly host: string
  readonly root: string
}

export interface RemoteEntry {
  readonly name: string
  readonly dir: boolean
  readonly path: string
}

export interface DirectoryListing {
  readonly root: string
  readonly entries: readonly RemoteEntry[]
}

export interface FilePreview {
  readonly name: string
  readonly text: string
}

export interface ReadToolArgs {
  readonly path: string
  readonly offset?: number | undefined
  readonly limit?: number | undefined
}

export interface WriteToolArgs {
  readonly path: string
  readonly content: string
}

export interface EditToolArgs {
  readonly path: string
  readonly oldText: string
  readonly newText: string
}

export interface BashToolArgs {
  readonly command: string
}

export type FileToolCall =
  | { readonly name: 'read'; readonly args: ReadToolArgs }
  | { readonly name: 'write'; readonly args: WriteToolArgs }
  | { readonly name: 'edit'; readonly args: EditToolArgs }

export type ToolCall =
  FileToolCall | { readonly name: 'bash'; readonly args: BashToolArgs }

export type ToolName = ToolCall['name']

export type ToolReviewRequest = ToolCall & WorkspaceTarget

export interface RemoteFs {
  browseDirectory(
    host: string,
    path: string,
    signal?: AbortSignal,
  ): Promise<DirectoryListing>
  readPreview(host: string, path: string, signal?: AbortSignal): Promise<string>
}

export interface ScreenHandle {
  log(text: string, user?: boolean): void
  answer(text: string): void
  stream(delta: string | null): void
  confirm(request: ToolReviewRequest, signal: AbortSignal): Promise<boolean>
  close(): Promise<void> | void
}
