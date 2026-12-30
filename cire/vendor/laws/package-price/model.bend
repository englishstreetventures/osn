# The model of a vendor package's price: `bend model.bend -o model.mjs`
# compiles package.bend, saving.bend, and the shared tools/bend/amount.bend the
# form reads amounts with, into one ES module, exports named `<file>:<def>`.
# The agreement tests in cire/vendor/tests/laws import it.

import Base
import ../../../../tools/bend/amount.bend as Amount
import ./package.bend as Package
import ./saving.bend as Saving
