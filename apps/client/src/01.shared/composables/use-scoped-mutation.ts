import { useMutation } from '@pinia/colada'
import { captureQueryScope } from '~/01.shared/lib/query-keys'

/** A response can arrive after logout, even for an operation started in another tab. */
export function useScopedMutation<Variables, Result>(mutation: (variables: Variables) => Promise<Result>, commit: (result: Result, variables: Variables, isCurrent: () => boolean) => void | Promise<void>) {
  return useMutation({
    onMutate: () => ({ isCurrent: captureQueryScope() }),
    mutation(variables: Variables, { isCurrent }) {
      if (!isCurrent())
        throw new DOMException('Session changed', 'AbortError')

      return mutation(variables)
    },
    async onSuccess(result, variables, { isCurrent }) {
      if (isCurrent())
        await commit(result, variables, isCurrent)
    },
  })
}
