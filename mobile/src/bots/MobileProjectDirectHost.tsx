import { lazy, Suspense, useSyncExternalStore } from 'react'
import { readProjectDirectRequest, subscribeProjectDirectRequest } from './project-direct-request'

const DirectPicker = lazy(() => import('./MobileProjectDirectPicker'))
export function MobileProjectDirectHost() {
  const request = useSyncExternalStore(
    subscribeProjectDirectRequest,
    readProjectDirectRequest,
    () => null
  )
  return request ? (
    <Suspense fallback={null}>
      <DirectPicker
        key={JSON.stringify([
          request.pairedHostId,
          request.executionHost,
          request.bot.id,
          request.agent
        ])}
        request={request}
      />
    </Suspense>
  ) : null
}
