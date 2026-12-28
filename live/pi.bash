# Bare, interactive pi opens the session picker. Every other pi call runs the Pi executable in
# pi.slice at nice 19, as live sessions do. `command pi` bypasses this function and the slice.
pi() {
    if [[ $- == *i* && $# == 0 && -t 0 && -t 1 && -z ${PI_LIVE:-} ]]; then
        "${BASH_SOURCE[0]%/*}/../pi-live"
    else
        systemd-run --user --scope --quiet --slice=pi.slice nice -n 19 pi "$@"
    fi
}
