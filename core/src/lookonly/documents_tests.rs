//! Commands that read PDFs and Word files (`documents`). Made-up documents only: copies of
//! scripts/fixtures/documents/ in a folder of the test's own, never anyone's real files.

use super::*;

macro_rules! fixture {
    ($name:literal) => {
        include_bytes!(concat!("../../../scripts/fixtures/documents/", $name)).as_slice()
    };
}

/// A made-up uncompressed PDF: its words are plain text in the file.
const UNCOMPRESSED: &[u8] = b"%PDF-1.4\n1 0 obj << /Type /Catalog >> endobj\nBT (made-up rent words) Tj ET\n%%EOF\n";

/// A made-up PDF whose first NUL byte is at `at`.
fn late_nul(at: usize) -> Vec<u8> {
    let mut v = b"%PDF-1.4\n(made-up rent words) Tj\n".to_vec();
    v.resize(at, b'a');
    v.extend_from_slice(b"\0\0 stream\n");
    v
}

/// A folder of made-up files, removed when the test ends.
struct Place {
    root: PathBuf,
    data: PathBuf,
}

impl Place {
    fn new(tag: &str) -> Place {
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().subsec_nanos();
        let root = std::env::temp_dir().join(format!("dunebot-doccmd-{tag}-{}-{nanos}", std::process::id()));
        let data = root.join("data");
        std::fs::create_dir_all(root.join("sub")).unwrap();
        std::fs::create_dir_all(root.join("textonly/deeper")).unwrap();
        std::fs::create_dir_all(root.join("wordonly")).unwrap();
        std::fs::create_dir_all(root.join(".ssh")).unwrap();
        for d in ["squeezed", "open", "late", "early", "past32k", "within32k", "code/src"] {
            std::fs::create_dir_all(root.join(d)).unwrap();
        }
        std::fs::create_dir_all(&data).unwrap();
        let files: &[(&str, &[u8])] = &[
            ("lease.pdf", fixture!("plain.pdf")),
            ("My Lease.pdf", fixture!("plain.pdf")),
            ("report.docx", fixture!("report.docx")),
            ("deck.pptx", fixture!("deck.pptx")),
            ("notes.odt", fixture!("notes.odt")),
            ("old.doc", fixture!("old.doc")),
            // Documents under other names: found by what's in them.
            ("scan.bin", fixture!("plain.pdf")),
            ("archive.zip", fixture!("report.docx")),
            ("letter.dat", fixture!("old.doc")),
            ("sealed.bin", fixture!("locked.docx")),
            ("setup.msi", fixture!("old.doc")),
            ("sub/renamed.txt", fixture!("plain.pdf")),
            // Not documents.
            ("notes.txt", b"rent is due on the first\n"),
            ("graph.dot", b"digraph { a -> b }\n"),
            ("textonly/a.txt", b"rent\n"),
            ("textonly/deeper/b.md", b"# rent\n"),
            ("wordonly/CV.docx", fixture!("report.docx")),
            // An off-limits place (policy::denied): named, never looked inside.
            (".ssh/lease.pdf", fixture!("plain.pdf")),
            (".ssh/scan.bin", fixture!("plain.pdf")),
            // For folder searches. A compressed PDF (made-up, a NUL byte at 272): binary to grep
            // and rg. An uncompressed one: no NUL byte, so they show its lines.
            ("squeezed/made.pdf", fixture!("made-by-macos.pdf")),
            ("open/plain.pdf", UNCOMPRESSED),
            // Its first NUL byte at 9,000: past git grep's 8,000, inside grep's 32 KB.
            ("late/late.pdf", &late_nul(9000)),
            // At 1,000: past ack's first block, inside git grep's 8,000.
            ("early/early.pdf", &late_nul(1000)),
            // Either side of grep's 32 KB.
            ("past32k/a.pdf", &late_nul(40_000)),
            ("within32k/a.pdf", &late_nul(20_000)),
            // A code folder holding a PDF and a Word file.
            ("code/src/main.rs", b"fn main() {}\n"),
            ("code/spec.pdf", UNCOMPRESSED),
            ("code/notes.docx", fixture!("report.docx")),
        ];
        for (name, bytes) in files {
            std::fs::write(root.join(name), bytes).unwrap();
        }
        // A plain zip that isn't a document.
        let mut z = zip::ZipWriter::new(std::fs::File::create(root.join("photos.zip")).unwrap());
        z.start_file("a.txt", zip::write::SimpleFileOptions::default()).unwrap();
        std::io::Write::write_all(&mut z, b"hello").unwrap();
        z.finish().unwrap();
        Place { root, data }
    }

    /// A file's path as the card shows it.
    fn at(&self, name: &str) -> String {
        policy::resolve(name, &self.root).display().to_string()
    }

    #[cfg(not(windows))]
    fn docs(&self, cmd: &str) -> Option<Documents> {
        documents(cmd, &self.root, &self.data)
    }

    /// The same, by the word-by-word reading Windows gets (and lines sh's splitter can't follow).
    fn loose(&self, cmd: &str) -> Option<Documents> {
        let mut seen = Seen { data_dir: self.data.clone(), ..Seen::default() };
        seen.loose(cmd, &self.root);
        seen.done()
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_document_is_found_by_what_is_in_it_whatever_it_is_called() {
    let p = Place::new("sniff");
    for name in ["lease.pdf", "report.docx", "deck.pptx", "notes.odt", "old.doc", "scan.bin", "archive.zip", "letter.dat", "sealed.bin"] {
        assert!(docs::is_document_file(&p.root.join(name)), "{name}");
    }
    for name in ["notes.txt", "graph.dot", "photos.zip", "setup.msi", "missing.pdf", "sub"] {
        assert!(!docs::is_document_file(&p.root.join(name)), "{name}");
    }
}

#[test]
fn the_word_by_word_reading_splits_like_cmd() {
    assert_eq!(loose_words(r#"type "My Lease.pdf" | findstr rent"#), ["type", "My Lease.pdf", "findstr", "rent"]);
    assert_eq!(loose_words(r#"python -c "print(open('a.pdf').read())""#), ["python", "-c", "print(open('a.pdf').read())"]);
    assert_eq!(loose_words("dir /b *.pdf>list.txt"), ["dir", "/b", "*.pdf", "list.txt"]);
}

// Every system: the word-by-word reading is what Windows gets.
#[test]
fn word_by_word_a_command_reading_a_document_is_caught() {
    let p = Place::new("loose");
    let d = p.loose("type lease.pdf").expect("type lease.pdf");
    assert_eq!(d.target, p.at("lease.pdf"));
    assert_eq!(d.detail, "a PDF, read by a command (type)");
    assert_eq!(p.loose(r#"type "My Lease.pdf""#).unwrap().target, p.at("My Lease.pdf"));
    assert_eq!(p.loose("findstr /c:rent scan.bin").unwrap().what, "a document");
    assert_eq!(p.loose("more < report.docx").unwrap().what, "a Word document");
    assert!(p.loose(r#"python -c "print(open('report.docx','rb').read())""#).is_some());
    // Copying shows nothing; reading the copy in the same line is still caught.
    assert_eq!(p.loose("copy lease.pdf elsewhere.txt"), None);
    assert!(p.loose("copy /y lease.pdf elsewhere.txt & type elsewhere.txt").is_some());
    // Folder searches: a compressed PDF only when shown as text.
    assert_eq!(p.loose("rg rent squeezed"), None);
    assert!(p.loose("rg -a rent squeezed").is_some());
    assert!(p.loose("rg rent open").is_some());
    assert!(p.loose("git grep rent -- late").is_some());
    assert_eq!(p.loose("grep -r rent late"), None);
    assert!(p.loose("TYPE.EXE *.pdf").is_some());
    assert!(p.loose("dir | findstr lease.pdf").is_some(), "a pipe: the words after it count");
    for quiet in ["dir *.pdf", "dir lease.pdf", "type notes.txt", "where pdftotext", "del lease.pdf", "echo lease.pdf", "start https://example.com/a.pdf"] {
        assert_eq!(p.loose(quiet), None, "{quiet}");
    }
}

#[cfg(not(windows))]
mod sh {
    use super::*;

    #[test]
    fn a_document_named_to_a_program_is_caught() {
        let p = Place::new("named");
        let d = p.docs("cat lease.pdf").unwrap();
        assert_eq!(d, Documents { target: p.at("lease.pdf"), what: "a PDF".into(), detail: "a PDF, read by a command (cat)".into() });
        for cmd in [
            "strings report.docx",
            "grep -a rent lease.pdf",
            "head -c 2000 lease.pdf | od -c",
            "pdftotext lease.pdf -",
            "textutil -convert txt -stdout report.docx",
            "qlmanage -p lease.pdf",
            "mdls lease.pdf",
            "pandoc report.docx -t plain",
            "docx2txt report.docx",
            "unzip -p report.docx word/document.xml",
            "unzip -p archive.zip word/document.xml",
            "/usr/bin/strings ./deck.pptx",
            "less notes.odt",
            "cat old.doc",
            "python3 parse.py --input=lease.pdf",
            "python3 parse.py < lease.pdf",
            "base64 -i lease.pdf",
            "cp lease.pdf copy.txt && cat copy.txt",
            "cp -p lease.pdf sub && strings sub/lease.pdf",
            "sudo cat lease.pdf",
            "git show HEAD:lease.pdf",
            "git diff lease.pdf",
            "unzip -p report.docx",
            "unzip -o report.docx",
            "grep rent squeezed/made.pdf",
        ] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        assert_eq!(p.docs("strings report.docx").unwrap().what, "a Word document");
        assert_eq!(p.docs("sudo -u me cat lease.pdf").unwrap().detail, "a PDF, read by a command (cat)");
        assert_eq!(p.docs("cp lease.pdf copy.txt && cat copy.txt").unwrap().target, p.at("copy.txt"));
        assert_eq!(p.docs("cat lease.pdf report.docx").unwrap().what, "2 documents");
    }

    #[test]
    fn a_document_under_another_name_is_caught_by_what_is_in_it() {
        let p = Place::new("renamed");
        for cmd in ["cat scan.bin", "strings letter.dat", "unzip -p archive.zip", "xxd sealed.bin", "cd sub && cat renamed.txt"] {
            let d = p.docs(cmd).unwrap_or_else(|| panic!("{cmd}"));
            assert!(d.what == "a document" || d.what.starts_with("a "), "{cmd}: {}", d.what);
        }
        assert_eq!(p.docs("cd sub && cat renamed.txt").unwrap().target, p.at("sub/renamed.txt"));
    }

    #[test]
    fn the_card_names_the_whole_path_even_with_spaces() {
        let p = Place::new("spaces");
        assert_eq!(p.docs(r#"cat "My Lease.pdf""#).unwrap().target, p.at("My Lease.pdf"));
        assert_eq!(p.docs(r"cat My\ Lease.pdf").unwrap().target, p.at("My Lease.pdf"));
        assert_eq!(p.docs(r#"cat "Not Here (1).pdf""#).unwrap().target, p.at("Not Here (1).pdf"));
        assert_eq!(p.docs(r#"cat "$DIR/lease.pdf""#).unwrap().target, "lease.pdf");
        let many = p.docs("cat lease.pdf report.docx deck.pptx notes.odt").unwrap();
        assert!(many.target.ends_with(" and 1 more"), "{}", many.target);
        assert_eq!(many.what, "4 documents");
    }

    #[test]
    fn a_pattern_that_picks_a_document_is_caught() {
        let p = Place::new("patterns");
        for cmd in ["cat *.pdf", "strings *.DOCX", "cat *", "head -n 5 ./*", "cat *.{pdf,txt}", "cat sub/*", "grep -a rent */*.txt *.pdf", "cat le?se.*"] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        assert_eq!(p.docs("cat *.pdf").unwrap().what, "the PDF or Word files a pattern picks");
        for quiet in ["cat *.txt", "cat textonly/*", "head textonly/*/*.md", "cat *.{txt,md}", "cat graph.d?t"] {
            assert_eq!(p.docs(quiet), None, "{quiet}");
        }
    }

    #[test]
    fn a_script_naming_a_document_is_caught() {
        let p = Place::new("scripts");
        for cmd in [
            "sh -c 'cat lease.pdf'",
            r#"bash -c "strings *.docx""#,
            r#"python3 -c "print(open('report.docx','rb').read())""#,
            r#"node -e "require('fs').readFileSync('My Lease.pdf')""#,
            r#"osascript -e 'read POSIX file "/tmp/x/lease.pdf"'"#,
        ] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        assert_eq!(p.docs("sh -c 'cat lease.pdf'").unwrap().target, p.at("lease.pdf"));
        // A `.dot` or `.doc` in a script counts only when that file is there and is a document.
        assert_eq!(p.docs(r#"python3 -c "import numpy as np; print(np.dot(a, b))""#), None);
        assert!(p.docs(r#"python3 -c "open('old.doc','rb').read()""#).is_some());
    }

    #[test]
    fn names_handed_on_to_another_program_are_caught() {
        let p = Place::new("handed");
        for cmd in [
            "cat $(ls *.pdf)",
            "strings `find . -name '*.pdf'`",
            "cat $(ls)",
            "ls | xargs cat",
            "find . -type f -exec cat {} +",
            r"find . -name '*.pdf' -exec pdftotext {} - \;",
            "find . -type f | xargs strings",
            "fd . | xargs cat",
        ] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        let d = p.docs("strings $(ls *.pdf)").unwrap();
        assert_eq!((d.target.as_str(), d.detail.as_str()), (p.at("*.pdf").as_str(), "the PDF or Word files a pattern picks, read by a command (strings)"));
        assert_eq!(p.docs("ls | xargs -0 cat").unwrap().detail, "the PDF or Word files a pattern picks, read by a command (cat)");
        assert_eq!(p.docs("find . -type f -exec strings {} +").unwrap().detail, "the PDF or Word files in a folder it goes through, read by a command (strings)");
        assert_eq!(p.docs("cat $(ls textonly)"), None);
        assert_eq!(p.docs("find textonly -type f | xargs cat"), None);
    }

    #[test]
    fn a_folder_search_counts_a_document_only_when_it_would_show_text() {
        let p = Place::new("narrow");
        // A compressed PDF: binary to them (they print "binary file matches" at most, no lines).
        for quiet in [
            "rg rent squeezed",
            "rg --binary rent squeezed",
            "rg -uuu rent squeezed",
            "grep -r rent squeezed",
            "grep -R -n rent squeezed",
            "git grep rent -- squeezed",
            "ag rent squeezed",
            "ack rent squeezed",
            "find squeezed -type f -exec grep rent {} +",
            "find squeezed -type f | xargs grep -l rent",
            "sudo rg rent squeezed",
        ] {
            assert_eq!(p.docs(quiet), None, "{quiet}");
        }
        // Shown as text: any document.
        for cmd in [
            "rg -a rent squeezed",
            "rg --text rent squeezed",
            "grep -a -r rent squeezed",
            "grep -r --binary-files=text rent squeezed",
            "git grep -a rent -- squeezed",
            "git grep --text rent squeezed",
            "find squeezed -type f -exec grep -a rent {} +",
            "find squeezed -type f -exec strings {} +",
            "find squeezed -type f | xargs cat",
        ] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        // An uncompressed PDF: they show its lines, so it counts without -a.
        for cmd in ["rg rent open", "grep -r rent open", "git grep rent open", "ag rent open", "ack rent open", "find open -type f -exec grep rent {} +"] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        // Each looks for a NUL byte as far as the program does.
        assert_eq!(p.docs("git grep rent late").unwrap().detail, "the PDF or Word files in a folder it goes through, read by a command (git grep)");
        assert_eq!(p.docs("grep -r rent late"), None);
        assert_eq!(p.docs("rg rent late"), None);
        assert!(p.docs("ack rent early").is_some());
        assert_eq!(p.docs("git grep rent early"), None);
        assert!(p.docs("grep -r rent past32k").is_some());
        assert_eq!(p.docs("grep -r rent within32k"), None);
        // (rg looks at 64 KB: this asks for it where rg itself would leave the file out.)
        assert!(p.docs("rg rent past32k").is_some());
        // Programs that read documents' text, or run one on each file.
        for cmd in ["rga rent squeezed", "pdfgrep -r rent squeezed", "rg --pre pdftotext rent squeezed", "rg --pre=pdftotext rent squeezed", "git grep --textconv rent squeezed"] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        // A document named to grep counts, compressed or not.
        assert!(p.docs("grep rent squeezed/made.pdf").is_some());
        assert!(p.docs("rg rent squeezed/*.pdf").is_some());
    }

    #[test]
    fn names_handed_to_a_program_that_shows_nothing_dont_count() {
        let p = Place::new("handed-quiet");
        for quiet in [
            "find . -type f | xargs wc -l",
            "wc -l $(find . -name '*.rs')",
            "find . -name '*.pdf' -exec rm {} \\;",
            "find . -name '*.pdf' -exec chmod 600 {} +",
            "find . -type f -exec ls -l {} +",
            "find . -name '*.pdf' -exec cp {} sub \\;",
            "ls | xargs rm",
            "ls | xargs -0 sudo rm -f",
            "cp $(ls *.pdf) sub",
            "rm $(find . -name '*.docx')",
            // find picking only another kind: what it hands on isn't a document.
            "find code -name '*.rs' -exec cat {} +",
            "find code -name '*.rs' | xargs cat",
        ] {
            assert_eq!(p.docs(quiet), None, "{quiet}");
        }
        for cmd in ["find . -type f | xargs cat", "strings $(ls *.pdf)", "cat $(find code -name '*.pdf')", "find code -name '*.rs' -o -name '*.pdf' -exec cat {} +"] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        // A code folder holding an uncompressed PDF and a Word file: plain rg asks for the PDF;
        // with only the Word file left, it doesn't.
        assert!(p.docs("rg main code").is_some());
        std::fs::remove_file(p.root.join("code/spec.pdf")).unwrap();
        assert_eq!(p.docs("rg main code"), None);
        assert_eq!(p.docs("grep -rn main code"), None);
    }

    #[test]
    fn a_plain_search_looks_inside_at_most_64_pdfs() {
        let p = Place::new("caps");
        let many = p.root.join("many");
        std::fs::create_dir_all(many.join("deeper")).unwrap();
        for i in 0..65 {
            std::fs::write(many.join(format!("{i}.pdf")), late_nul(300)).unwrap();
        }
        // An uncompressed one, but below the 65 compressed ones the walk reads first.
        std::fs::write(many.join("deeper/open.pdf"), UNCOMPRESSED).unwrap();
        assert_eq!(p.docs("rg rent many"), None);
        assert!(p.docs("rg rent many/deeper").is_some());
        assert!(p.docs("rg -a rent many").is_some());
    }

    #[test]
    fn a_recursive_search_is_caught_where_documents_are() {
        let p = Place::new("search");
        for cmd in ["grep -a -r rent .", "grep -ar rent", "grep -r --binary-files=text rent .", "rg -a rent", "egrep -R -a rent ."] {
            let d = p.docs(cmd).unwrap_or_else(|| panic!("{cmd}"));
            assert_eq!(d.what, "the PDF or Word files in a folder it goes through", "{cmd}");
        }
        assert_eq!(p.docs("grep -a -r rent .").unwrap().target, p.at("."));
        // Without -a, a PDF still counts: one with no NUL byte early on (an uncompressed one, like
        // this made-up one) is text to grep and rg, and they show its lines.
        for cmd in ["grep -r rent .", "rg rent", "rg -uu rent .", "rg -uuu rent", "rg --binary rent .", "grep -Rn rent ./"] {
            assert!(p.docs(cmd).is_some(), "{cmd}");
        }
        // The walk goes by names: a PDF renamed .txt in a folder isn't seen there.
        assert_eq!(p.docs("grep -r rent sub"), None);
        // A Word file is a zip: binary to grep and rg unless they're told to show it as text.
        assert_eq!(p.docs("grep -r rent wordonly"), None);
        assert!(p.docs("grep -a -r rent wordonly").is_some());
        // No document under it, or not a recursive search.
        for quiet in ["grep -a rent notes.txt", "grep -a -r rent textonly", "rg -uuu rent textonly", "grep rent notes.txt", "rg rent textonly"] {
            assert_eq!(p.docs(quiet), None, "{quiet}");
        }
    }

    #[test]
    fn commands_that_only_name_a_document_or_write_one_are_not_caught() {
        let p = Place::new("quiet");
        for quiet in [
            "ls -l *.pdf",
            "ls lease.pdf",
            "wc -c lease.pdf",
            "file lease.pdf scan.bin",
            "stat lease.pdf",
            "shasum -a 256 lease.pdf",
            "find . -name '*.pdf'",
            "mdfind -name lease.pdf",
            "mv lease.pdf old-lease.pdf",
            "rm -f scan.bin",
            // Copying, linking, sizes, dates, modes, git's bookkeeping, a zip's list of parts.
            "cp lease.pdf backup.pdf",
            "cp -R . /tmp/elsewhere",
            "ln -s lease.pdf link.pdf",
            "du -h lease.pdf",
            "touch lease.pdf",
            "chmod 600 lease.pdf report.docx",
            "git add lease.pdf",
            "git -C . mv lease.pdf old.pdf",
            "git rm --cached report.docx",
            "git status --short lease.pdf",
            "unzip -l report.docx",
            "unzip -lv report.docx",
            "zipinfo report.docx",
            "sudo ls -l lease.pdf",
            "sudo -u nobody cp lease.pdf /tmp/x.pdf",
            "time stat lease.pdf",
            "env LANG=C ls lease.pdf",
            "open lease.pdf",
            "echo lease.pdf",
            "cat notes.txt",
            "cat missing.txt",
            "dot -Tsvg graph.dot",
            "pandoc notes.md -o notes.pdf",
            "curl -o x.pdf https://example.com/x.pdf",
            "wget -O x.pdf https://example.com/x.pdf",
            "curl -sSL https://example.com/a.pdf",
            "grep -rn \"report.pdf\" textonly",
            "grep -e lease.pdf notes.txt",
            "unzip -l photos.zip",
            "cat photos.zip",
            "git log --oneline",
            r#"git commit -m "Update report.pdf""#,
            r#"gh pr create --title "Fix lease.pdf export" --body "See CV.docx""#,
        ] {
            assert_eq!(p.docs(quiet), None, "{quiet}");
        }
    }

    #[test]
    fn in_an_off_limits_place_a_document_counts_by_name_and_nothing_is_looked_inside() {
        let p = Place::new("offlimits");
        std::fs::write(p.data.join("secret.bin"), fixture!("plain.pdf")).unwrap();
        std::fs::write(p.data.join("x.pdf"), fixture!("plain.pdf")).unwrap();
        assert_eq!(p.docs("cat .ssh/lease.pdf").unwrap().target, p.at(".ssh/lease.pdf"));
        assert!(p.docs("cat .ssh/*.pdf").is_some());
        assert_eq!(p.docs(&format!("cat {}", p.data.join("x.pdf").display())).unwrap().what, "a PDF");
        // Not opened there, so a renamed one isn't found (the command's own rules still apply).
        assert_eq!(p.docs("cat .ssh/scan.bin"), None);
        assert_eq!(p.docs(&format!("cat {}", p.data.join("secret.bin").display())), None);
    }
}
