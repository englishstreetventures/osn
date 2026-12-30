# The model of a gift's amount: `bend model.bend -o model.mjs` compiles
# gift.bend, and the shared tools/bend/amount.bend it reads text with, into one
# ES module, exports named `<file>:<def>`. The agreement tests in
# cire/api/tests/laws and cire/invites/tests/laws import it.

import Base
import ../../../../tools/bend/amount.bend as Amount
import ./gift.bend as Gift
