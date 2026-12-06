fn main() {
    println!("cargo:rerun-if-changed=Klark.QuizMaster.rc");
    println!("cargo:rerun-if-changed=../frontend/src/assets/Klark.QuizMaster.ico");
    // The Windows icon is embedded after cargo build by build.bat/tools/embed-icon.ps1.
    // This avoids requiring Windows SDK rc.exe/cvtres.exe on the developer PC.
}
