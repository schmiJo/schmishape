#!/bin/bash

if type update-alternatives >/dev/null 2>&1; then
    # Remove previous link if it doesn't use update-alternatives
    if [ -L '/usr/bin/${executable}' -a -e '/usr/bin/${executable}' -a "`readlink '/usr/bin/${executable}'`" != '/etc/alternatives/${executable}' ]; then
        rm -f '/usr/bin/${executable}'
    fi
    update-alternatives --install '/usr/bin/${executable}' '${executable}' '/opt/${sanitizedProductName}/${executable}' 100 || ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
else
    ln -sf '/opt/${sanitizedProductName}/${executable}' '/usr/bin/${executable}'
fi

# Check if user namespaces are supported by the kernel and working with a quick test:
if ! { [[ -L /proc/self/ns/user ]] && unshare --user true; }; then
    # Use SUID chrome-sandbox only on systems without user namespaces:
    chmod 4755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
else
    chmod 0755 '/opt/${sanitizedProductName}/chrome-sandbox' || true
fi

if hash update-mime-database 2>/dev/null; then
    update-mime-database /usr/share/mime || true
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi

# Install apparmor profile. (Ubuntu 24+)
# First check if the version of AppArmor running on the device supports our profile.
# This is in order to keep backwards compatibility with Ubuntu 22.04 which does not support abi/4.0.
# In that case, we just skip installing the profile since the app runs fine without it on 22.04.
#
# Those apparmor_parser flags are akin to performing a dry run of loading a profile.
# https://wiki.debian.org/AppArmor/HowToUse#Dumping_profiles
#
# Unfortunately, at the moment AppArmor doesn't have a good story for backwards compatibility.
# https://askubuntu.com/questions/1517272/writing-a-backwards-compatible-apparmor-profile
if apparmor_status --enabled > /dev/null 2>&1; then
  APPARMOR_PROFILE_SOURCE='/opt/${sanitizedProductName}/resources/apparmor-profile'
  APPARMOR_PROFILE_TARGET='/etc/apparmor.d/${executable}'
  if apparmor_parser --skip-kernel-load --debug "$APPARMOR_PROFILE_SOURCE" > /dev/null 2>&1; then
    cp -f "$APPARMOR_PROFILE_SOURCE" "$APPARMOR_PROFILE_TARGET"

    # Updating the current AppArmor profile is not possible and probably not meaningful in a chroot'ed environment.
    # Use cases are for example environments where images for clients are maintained.
    # There, AppArmor might correctly be installed, but live updating makes no sense.
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      # Extra flags taken from dh_apparmor:
      # > By using '-W -T' we ensure that any abstraction updates are also pulled in.
      # https://wiki.debian.org/AppArmor/Contribute/FirstTimeProfileImport
      apparmor_parser --replace --write-cache --skip-read-cache "$APPARMOR_PROFILE_TARGET"
    fi
  else
    echo "Skipping the installation of the AppArmor profile as this version of AppArmor does not seem to support the bundled profile"
  fi
fi

# From here on schmishape's own: the source its updates come from, as the page of it says to add by hand. Only when it's new
# here, or comes after a version that didn't bring it, so that who takes it away has it gone for good.
# If it went along with the app, after-remove.sh left a note, and it comes back with the app too.
NOTE=/var/lib/schmishape-source
if [ "$1" = configure ] && { [ -z "$2" ] || [ -e "$NOTE" ] || dpkg --compare-versions "$2" lt 1.0.53; }; then
  rm -f "$NOTE"
  SOURCE=/etc/apt/sources.list.d/schmishape.list
  SIGNED=/usr/share/keyrings/schmishape.gpg
  if [ -d /etc/apt/sources.list.d ] && [ ! -e "$SOURCE" ]; then
    mkdir -p /usr/share/keyrings
    echo 'mDMEazNwRRYJKwYBBAHaRw8BAQdAvSU6tCgsdJnWLOvIg+/pKMymZvcPH/L2J4wocl6n6lS0GHNjaG1pc2hhcGUgYXB0IChzY2htaUpvKYiQBBMWCgA4FiEEUaEH0U2H5ukKG7ncb/1l+D8z+NUFAmszcEUCGwMFCwkIBwIGFQoJCAsCBBYCAwECHgECF4AACgkQb/1l+D8z+NUQXgD/dAR0HhRgDHe4qoXabUBaNUVoG5jUMpLJnBX7u7s7300BAKBhsidhUKzWE152FHkjFkkb3rMB+A8RVvy1vjoZG9QC' | base64 -d > "$SIGNED" && chmod 644 "$SIGNED" &&
      echo "deb [arch=amd64 signed-by=$SIGNED] https://github.com/schmiJo/apt/releases/download/stable ./" > "$SOURCE" && chmod 644 "$SOURCE" || true
  fi
fi
exit 0
