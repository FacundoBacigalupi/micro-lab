#!/usr/bin/env bash
# Builds the compiler that runs inside the page: the C++ compiler of GCC, and the assembler, the linker and objcopy of
# binutils, as WebAssembly: old versions for the AVR chips, the ones of the Arduino core, and new ones for the ARM of the Raspberry
# Pi Pico (the steps that start with pico-). Everything comes from the official sources, checked against sources*.sha256.
#
#   compiler/build.sh <work folder> [step…]     (without steps, all of them)
#
# The result is in <work folder>/out: tools/ and pico/ (the programs), sources/ and sources-pico/ (what they were built from, to
# publish next to them, as the GPL asks). A step that is done is not repeated; delete the work folder to start over. It installs nothing in the
# system: it needs gcc, make, perl, python3, curl, xz and git.
set -euo pipefail

HERE=$(cd "$(dirname "$0")" && pwd)
WORK=$(mkdir -p "${1:?usage: build.sh <work folder>}" && cd "$1" && pwd)
shift
ONLY=" $* "
JOBS=${JOBS:-$(nproc)}

EMSDK=4.0.7
M4=m4-1.4.19
GMP=gmp-6.3.0
MPFR=mpfr-4.2.1
MPC=mpc-1.3.1
BINUTILS=binutils-2.26.1
GCC=gcc-7.3.0
# The ones that made the libraries of arduino-pico 6.5.0: a C++ library only goes with the headers and the compiler of its version.
PICO_BINUTILS=binutils-2.43.1
PICO_GCC=gcc-16.1.0
PICO_NEWLIB=newlib-4.6.0.20260123

step() { # step <name> <function>: runs it once, with its output in a file
  [ -e "$WORK/done/$1" ] && return
  [ "$ONLY" = "  " ] || [[ $ONLY == *" $1 "* ]] || return 0
  echo "== $1 ($(date +%T))"
  mkdir -p "$WORK/done" "$WORK/logs"
  # Not inside the `if`: there bash goes on after a command that fails.
  local status=0
  set +e
  (set -euo pipefail; cd "$WORK"; "$2") > "$WORK/logs/$1.log" 2>&1
  status=$?
  set -e
  if [ $status -ne 0 ]; then
    echo "== $1 failed; the end of its output:"
    grep -n -E "error:|Error |undefined symbol" "$WORK/logs/$1.log" | head -40 || true
    tail -n 40 "$WORK/logs/$1.log"
    exit 1
  fi
  touch "$WORK/done/$1"
}

# The servers of GNU, one after the other: the first one does not always answer. The hash of each file is checked later.
MIRRORS=(https://ftp.gnu.org/gnu https://mirrors.kernel.org/gnu https://ftpmirror.gnu.org)

get() { # get <folder> <address…>: downloads a file from the first address that has it
  local file=$1/${2##*/}
  shift
  [ -e "$file" ] && return
  for url in "$@"; do
    if curl -fsSL --connect-timeout 20 --retry 2 -o "$file.part" "$url"; then
      mv "$file.part" "$file"
      return
    fi
  done
  return 1
}

get_gnu() { get "$1" "${MIRRORS[@]/%//$2}"; } # get_gnu <folder> <path in the server>

download() {
  mkdir -p sources
  for path in m4/$M4.tar.xz gmp/$GMP.tar.xz mpfr/$MPFR.tar.xz mpc/$MPC.tar.gz binutils/$BINUTILS.tar.bz2 gcc/$GCC/$GCC.tar.xz; do
    get_gnu sources "$path"
  done
  (cd sources && sha256sum -c "$HERE/sources.sha256")
}

unpack() {
  mkdir -p src
  for file in sources/*.tar.*; do tar -xf "$file" -C src; done
  # These versions are older than WebAssembly: the lists of known machines come from a newer package.
  for list in config.sub config.guess; do
    find src/$BINUTILS src/$GCC src/$MPC src/$MPFR -name $list -exec cp "src/$MPFR/$list" {} \; 2>/dev/null || true
  done
  for file in "$HERE"/patches/*.patch; do
    [ -e "$file" ] || continue
    local name; name=$(basename "$file")
    patch -d "src/${name%%.patch}" -p1 < "$file"
  done
}

emscripten() {
  [ -d emsdk ] || git clone -q --depth 1 --branch $EMSDK https://github.com/emscripten-core/emsdk.git
  emsdk/emsdk install $EMSDK
  emsdk/emsdk activate $EMSDK
}

native_m4() {
  mkdir -p build/m4 && cd build/m4
  "$WORK/src/$M4/configure" --prefix="$WORK/native" --disable-dependency-tracking
  make -j"$JOBS" && make install
}

use_emscripten() {
  # shellcheck disable=SC1091
  EMSDK_QUIET=1 source "$WORK/emsdk/emsdk_env.sh"
  export PATH="$WORK/native/bin:$PATH"
  # The sources are C and C++ of their time: what a compiler of today refuses in them is only told.
  OLD="-Wno-implicit-function-declaration -Wno-implicit-int -Wno-int-conversion -Wno-incompatible-function-pointer-types -Wno-everything"
  # emscripten declares psignal, which these sources define again when they do not find it to link with.
  OLD="$OLD -DHAVE_PSIGNAL=1"
  export CC=emcc CXX=em++ AR=emar RANLIB=emranlib NM=emnm
  export CFLAGS="-O2 -std=gnu11 $OLD" CXXFLAGS="-O2 -std=gnu++11 $OLD"
  export CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ CFLAGS_FOR_BUILD="-O1 -w" CXXFLAGS_FOR_BUILD="-O1 -w -std=gnu++11"
}
HOST=(--build=x86_64-pc-linux-gnu --host=wasm32-unknown-emscripten)

numbers() {
  use_emscripten
  local to="$WORK/wasm"
  mkdir -p build/gmp build/mpfr build/mpc
  (cd build/gmp && "$WORK/src/$GMP/configure" --build=x86_64-pc-linux-gnu --host=none --disable-assembly --disable-shared --prefix="$to" && make -j"$JOBS" && make install)
  (cd build/mpfr && "$WORK/src/$MPFR/configure" "${HOST[@]}" --disable-shared --with-gmp="$to" --prefix="$to" && make -j"$JOBS" && make install)
  (cd build/mpc && "$WORK/src/$MPC/configure" "${HOST[@]}" --disable-shared --with-gmp="$to" --with-mpfr="$to" --prefix="$to" && make -j"$JOBS" && make install)
}

# A module that the page starts by hand, with a file system in memory.
LINK="-O2 -sMODULARIZE=1 -sEXPORT_ES6=1 -sINVOKE_RUN=0 -sEXIT_RUNTIME=1 -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=8MB -sFORCE_FILESYSTEM=1 -sEXPORTED_RUNTIME_METHODS=FS,callMain -sENVIRONMENT=web,worker,node"

keep() { # keep <program> <name> [folder]: emcc leaves the script under the name of the program and the .wasm next to it
  local to="$WORK/out/${3:-tools}"
  mkdir -p "$to"
  local wasm; wasm=$(basename "${1%.*}").wasm
  sed "s/\\b$(basename "$wasm" | sed 's/[.]/\\./g')/$2.wasm/g" "$1" > "$to/$2.mjs"
  cp "$(dirname "$1")/$wasm" "$to/$2.wasm"
}

binutils() {
  use_emscripten
  mkdir -p build/binutils && cd build/binutils
  [ -e Makefile ] || "$WORK/src/$BINUTILS/configure" "${HOST[@]}" --target=avr --disable-nls --disable-werror --disable-shared --disable-plugins --disable-gdb --disable-sim --disable-install-libbfd --disable-doc
  make -j"$JOBS" configure-host MAKEINFO=true
  make -j"$JOBS" all-libiberty all-bfd all-opcodes MAKEINFO=true
  # Some of its functions are called through pointers of another type, which WebAssembly does not allow by itself.
  LINK="$LINK -sEMULATE_FUNCTION_POINTER_CASTS=1"
  make -j"$JOBS" -C gas as-new LDFLAGS="$LINK" MAKEINFO=true
  make -C ld ldemul-list.h
  make -j"$JOBS" -C ld ld-new LDFLAGS="$LINK" MAKEINFO=true
  make -j"$JOBS" -C binutils objcopy LDFLAGS="$LINK" MAKEINFO=true
  keep gas/as-new avr-as
  keep ld/ld-new avr-ld
  keep binutils/objcopy avr-objcopy
}

compiler() {
  use_emscripten
  mkdir -p build/gcc && cd build/gcc
  [ -e Makefile ] || "$WORK/src/$GCC/configure" "${HOST[@]}" --target=avr --enable-languages=c,c++ --disable-nls --disable-werror --disable-shared --disable-libssp --disable-libada --disable-lto --disable-plugin --disable-bootstrap --disable-libcc1 --with-dwarf2 --with-gmp="$WORK/wasm" --with-mpfr="$WORK/wasm" --with-mpc="$WORK/wasm"
  make -j"$JOBS" configure-gcc all-build-libiberty all-build-libcpp all-libiberty all-libcpp all-libdecnumber all-libbacktrace all-zlib MAKEINFO=true
  # The programs that write parts of the compiler run on this machine, not in the page.
  make -j"$JOBS" -C gcc cc1plus LDFLAGS="$LINK" CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ CFLAGS_FOR_BUILD="-O1 -w" CXXFLAGS_FOR_BUILD="-O1 -w -std=gnu++11" LDFLAGS_FOR_BUILD= MAKEINFO=true
  keep gcc/cc1plus cc1plus
}

# The part of GCC that goes inside every program (division, multiplication…), for each kind of chip. It is made with a GCC that
# runs on this machine, from the same sources.
libgcc() {
  export PATH="$WORK/native/bin:$PATH" CFLAGS="-O1 -w -std=gnu11" CXXFLAGS="-O1 -w -std=gnu++11"
  mkdir -p build/native-binutils build/native-numbers build/native-gcc
  (cd build/native-binutils
    [ -e Makefile ] || "$WORK/src/$BINUTILS/configure" --target=avr --prefix="$WORK/native" --disable-nls --disable-werror --disable-gdb --disable-sim
    make -j"$JOBS" MAKEINFO=true && make install MAKEINFO=true)
  for library in $GMP $MPFR $MPC; do
    mkdir -p "build/native-numbers/$library"
    (cd "build/native-numbers/$library"
      "$WORK/src/$library/configure" --disable-shared --prefix="$WORK/native" --with-gmp="$WORK/native" --with-mpfr="$WORK/native"
      make -j"$JOBS" && make install)
  done
  (cd build/native-gcc
    [ -e Makefile ] || "$WORK/src/$GCC/configure" --target=avr --prefix="$WORK/native" --enable-languages=c --disable-nls --disable-werror --disable-shared --disable-libssp --disable-libada --disable-lto --disable-bootstrap --with-dwarf2 --with-gmp="$WORK/native" --with-mpfr="$WORK/native" --with-mpc="$WORK/native"
    make -j"$JOBS" all-gcc all-target-libgcc MAKEINFO=true)
  mkdir -p out/tools
  for arch in avr5 avr25; do
    native/bin/avr-objcopy --strip-debug "build/native-gcc/avr/$arch/libgcc/libgcc.a" "out/tools/libgcc-$arch.a"
  done
}

papers() {
  rm -rf out/sources && mkdir -p out/sources
  cp sources/{gmp,mpfr,mpc,binutils,gcc}-* out/sources/
  mkdir -p out/sources/recipe && cp -r "$HERE"/. out/sources/recipe/
  cp src/$GCC/COPYING3 out/tools/COPYING3
  cat > out/tools/README.md <<END
WebAssembly builds of cc1plus ($GCC) and of as, ld and objcopy ($BINUTILS) for AVR, with $GMP, $MPFR and $MPC, made with
emscripten $EMSDK. They are free software under the GNU General Public License, version 3 or later (COPYING3; $GMP, $MPFR and
$MPC under the GNU Lesser General Public License). They come with no warranty. Their sources, changes and build script are
published next to this build.
END
  (cd out && sha256sum tools/* > tools.sha256)
}

pico_download() {
  mkdir -p sources-pico
  get_gnu sources-pico binutils/$PICO_BINUTILS.tar.xz
  get_gnu sources-pico gcc/$PICO_GCC/$PICO_GCC.tar.xz
  get sources-pico https://sourceware.org/pub/newlib/$PICO_NEWLIB.tar.gz https://mirrors.kernel.org/sourceware/newlib/$PICO_NEWLIB.tar.gz
  (cd sources-pico && sha256sum -c "$HERE/sources-pico.sha256")
  mkdir -p src
  tar -xf sources-pico/$PICO_BINUTILS.tar.xz -C src
  tar -xf sources-pico/$PICO_GCC.tar.xz -C src
}

use_new_language() { # these sources are of today, and need a newer C++
  use_emscripten
  export CFLAGS="-O2 $OLD" CXXFLAGS="-O2 $OLD" CFLAGS_FOR_BUILD="-O1 -w" CXXFLAGS_FOR_BUILD="-O1 -w"
}

pico_binutils() {
  use_new_language
  mkdir -p build/pico-binutils && cd build/pico-binutils
  [ -e Makefile ] || "$WORK/src/$PICO_BINUTILS/configure" "${HOST[@]}" --target=arm-none-eabi --disable-nls --disable-werror --disable-shared --disable-plugins --disable-gdb --disable-gdbserver --disable-sim --disable-gprofng --disable-libctf --disable-doc --without-zstd
  make -j"$JOBS" configure-host MAKEINFO=true
  make -j"$JOBS" all-libiberty all-bfd all-opcodes all-zlib all-libsframe MAKEINFO=true
  LINK="$LINK -sEMULATE_FUNCTION_POINTER_CASTS=1"
  make -j"$JOBS" -C gas as-new LDFLAGS="$LINK" MAKEINFO=true
  make -C ld ldemul-list.h
  make -j"$JOBS" -C ld ld-new LDFLAGS="$LINK" MAKEINFO=true
  make -j"$JOBS" -C binutils objcopy LDFLAGS="$LINK" MAKEINFO=true
  keep gas/as-new arm-as pico
  keep ld/ld-new arm-ld pico
  keep binutils/objcopy arm-objcopy pico
}

pico_compiler() {
  use_new_language
  mkdir -p build/pico-gcc && cd build/pico-gcc
  local build=(CC_FOR_BUILD=gcc CXX_FOR_BUILD=g++ "CFLAGS_FOR_BUILD=-O1 -w" "CXXFLAGS_FOR_BUILD=-O1 -w" LDFLAGS_FOR_BUILD= MAKEINFO=true)
  # What changes the programs is as in the compiler of arduino-pico.
  [ -e Makefile ] || "$WORK/src/$PICO_GCC/configure" "${HOST[@]}" --target=arm-none-eabi --with-cpu=cortex-m0plus --with-no-thumb-interwork --with-newlib --enable-threads=no --disable-__cxa_atexit --disable-decimal-float --disable-wchar_t --enable-languages=c,c++ --disable-nls --disable-werror --disable-shared --disable-libssp --disable-lto --disable-plugin --disable-bootstrap --disable-libcc1 --without-zstd --without-isl --with-gmp="$WORK/wasm" --with-mpfr="$WORK/wasm" --with-mpc="$WORK/wasm"
  make -j"$JOBS" configure-gcc all-build-libiberty all-build-libcpp all-libiberty all-libcpp all-libcody all-libdecnumber all-libbacktrace all-zlib "${build[@]}"
  make -j"$JOBS" -C gcc cc1plus LDFLAGS="$LINK" "${build[@]}"
  keep gcc/cc1plus cc1plus pico
}

pico_papers() {
  rm -rf out/sources-pico && mkdir -p out/sources-pico
  cp sources-pico/* out/sources-pico/
  cp src/$PICO_GCC/COPYING3 out/pico/COPYING3
  cp src/$PICO_GCC/COPYING.RUNTIME out/pico/COPYING.RUNTIME
  tar -xzOf sources-pico/$PICO_NEWLIB.tar.gz $PICO_NEWLIB/COPYING.NEWLIB > out/pico/COPYING.NEWLIB
  cat > out/pico/README.md <<END
WebAssembly builds of cc1plus ($PICO_GCC) and of as, ld and objcopy ($PICO_BINUTILS) for ARM, with $GMP, $MPFR and $MPC, made with
emscripten $EMSDK. They are free software under the GNU General Public License, version 3 or later (COPYING3; $GMP, $MPFR and
$MPC under the GNU Lesser General Public License). They come with no warranty. Their sources and build script are published next
to this build. COPYING.RUNTIME and COPYING.NEWLIB are for the compiled libraries that go with them.
END
}

step download download
step unpack unpack
step emscripten emscripten
step m4 native_m4
step numbers numbers
step binutils binutils
step gcc compiler
step libgcc libgcc
step papers papers
step pico-download pico_download
step pico-binutils pico_binutils
step pico-gcc pico_compiler
step pico-papers pico_papers
