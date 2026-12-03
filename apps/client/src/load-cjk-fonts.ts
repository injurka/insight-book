import { initCjkFontsLoader } from '~/01.shared/lib/cjk-fonts'
import { isTauriBuild } from '~/01.shared/lib/env'

if (!isTauriBuild)
  initCjkFontsLoader()
