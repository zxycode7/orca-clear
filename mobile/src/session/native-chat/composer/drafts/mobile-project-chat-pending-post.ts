import type { MobileProjectPendingPost } from './mobile-native-chat-saved-drafts'
import { saveMobileNativeChatDraft } from './mobile-native-chat-draft-persistence'

export const projectPosts = new Map<string, MobileProjectPendingPost>()

export function reserveMobileProjectPost(
  scope: string,
  text: string,
  images: readonly string[],
  mint: () => string
) {
  const body = JSON.stringify([text, images])
  const previous = projectPosts.get(scope)
  const post = previous?.body === body ? previous : { id: mint(), body }
  projectPosts.set(scope, post)
  saveMobileNativeChatDraft(scope, 'immediate')
  return {
    id: post.id,
    acknowledge: () => {
      if (projectPosts.get(scope) === post) {
        projectPosts.delete(scope)
        saveMobileNativeChatDraft(scope, 'immediate')
      }
    }
  }
}
