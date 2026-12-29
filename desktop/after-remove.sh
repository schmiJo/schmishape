#!/bin/bash

# Delete the link to the binary
# update-alternatives --remove <name> <path>: 'path' must be the registered alternative binary,
# not the generic symlink — see https://man7.org/linux/man-pages/man1/update-alternatives.1.html
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

# Remove and unload apparmor profile.
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  # Unload the profile from the running kernel before deleting the file so the
  # policy is not left enforced until the next reboot.  Mirror the chroot guard
  # used in the after-install script — live AppArmor operations are not
  # meaningful inside a chroot.
  # https://wiki.debian.org/AppArmor/HowToUse
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

# From here on schmishape's own: the source of its updates goes with it, unless coreshape still gets its updates there.
if [ "$1" = remove ] || [ "$1" = purge ]; then
  if ! dpkg -s coreshape 2>/dev/null | grep -q '^Status: .* ok installed'; then
    if [ "$1" = remove ] && [ -e /etc/apt/sources.list.d/schmishape.list ]; then touch /var/lib/schmishape-source; fi
    rm -f /etc/apt/sources.list.d/schmishape.list /usr/share/keyrings/schmishape.gpg
  fi
  if [ "$1" = purge ]; then rm -f /var/lib/schmishape-source; fi
fi
exit 0
