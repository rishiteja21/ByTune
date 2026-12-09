#!/bin/bash

# Runs after the deb or rpm package is removed, and also during an upgrade: a deb passes
# "upgrade" before the new version's install script runs, but an rpm upgrade runs this old
# package's script AFTER the new one's (with "1"), so cleaning up then would take away the
# command link and the AppArmor profile the new version just installed. Only a real removal
# cleans up: deb "remove"/"purge", rpm "0".
case "$1" in
  remove|purge|0) ;;
  *) exit 0 ;;
esac

# Delete the link to the binary
if type update-alternatives >/dev/null 2>&1; then
    update-alternatives --remove '${executable}' '/opt/${sanitizedProductName}/${executable}'
else
    rm -f '/usr/bin/${executable}'
fi

APPARMOR_PROFILE_DEST='/etc/apparmor.d/${executable}'

# Remove and unload the AppArmor profile (installed for Ubuntu 24.04 and newer).
if [ -f "$APPARMOR_PROFILE_DEST" ]; then
  if apparmor_status --enabled > /dev/null 2>&1; then
    if ! { [ -x '/usr/bin/ischroot' ] && /usr/bin/ischroot; } && hash apparmor_parser 2>/dev/null; then
      apparmor_parser --remove "$APPARMOR_PROFILE_DEST" || true
    fi
  fi
  rm -f "$APPARMOR_PROFILE_DEST"
fi

if hash update-desktop-database 2>/dev/null; then
    update-desktop-database /usr/share/applications || true
fi
