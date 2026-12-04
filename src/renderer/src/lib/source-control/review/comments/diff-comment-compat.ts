import type {
  DiffComment,
  DiffCommentSource
} from '../../../../../../shared/file-review/diff-comment-types'

export function getDiffCommentSource(comment: Pick<DiffComment, 'source'>): DiffCommentSource {
  return comment.source === 'markdown' ? 'markdown' : 'diff'
}

export function isDiffComment(comment: Pick<DiffComment, 'source'>): boolean {
  return getDiffCommentSource(comment) === 'diff'
}

export function isMarkdownComment(comment: Pick<DiffComment, 'source'>): boolean {
  return getDiffCommentSource(comment) === 'markdown'
}

export function getDiffCommentLineLabel(
  comment: Pick<DiffComment, 'lineNumber' | 'startLine'>,
  compact = false
): string {
  if (comment.startLine !== undefined && comment.startLine !== comment.lineNumber) {
    return compact
      ? `L${comment.startLine}-L${comment.lineNumber}`
      : `Lines ${comment.startLine}-${comment.lineNumber}`
  }
  return compact ? `L${comment.lineNumber}` : `Line ${comment.lineNumber}`
}

export function commentsForDiffFile(
  comments: readonly DiffComment[] | undefined | null,
  filePath: string,
  commitOid?: string
): DiffComment[] {
  const version = commitOid && `commit:${commitOid}`
  return (comments ?? []).filter(
    (comment) =>
      comment.filePath === filePath &&
      isDiffComment(comment) &&
      (!comment.diffIdentity?.startsWith('commit:') || comment.diffIdentity === version)
  )
}
