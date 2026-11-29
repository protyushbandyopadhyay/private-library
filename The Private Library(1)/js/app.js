
/* =========================================
   THE PRIVATE LIBRARY
   IndexedDB + Book Import
========================================= */

/* =====================================
   PDF.JS CONFIGURATION
===================================== */

import * as pdfjsLib from "./vendor/pdf.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
    new URL("./vendor/pdf.worker.mjs", import.meta.url).href;


/* 1. DATABASE CONFIGURATION */

const DB_NAME = "PrivateLibraryDB";
const DB_VERSION = 1;
const STORE_NAME = "books";

let db;


/* 2. OPEN DATABASE */

function openDatabase() {

    return new Promise((resolve, reject) => {

        const request = indexedDB.open(DB_NAME, DB_VERSION);

        request.onupgradeneeded = event => {

            const database = event.target.result;

            if (!database.objectStoreNames.contains(STORE_NAME)) {

                database.createObjectStore(STORE_NAME, {
                    keyPath: "id",
                    autoIncrement: true
                });

            }

        };

        request.onsuccess = event => {
            resolve(event.target.result);
        };

        request.onerror = event => {
            reject(event.target.error);
        };

    });

}


/* 3. DATABASE OPERATIONS */

function getAllBooks() {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            STORE_NAME,
            "readonly"
        );

        const store = transaction.objectStore(STORE_NAME);

        const request = store.getAll();

        request.onsuccess = () => resolve(request.result);

        request.onerror = () => reject(request.error);

    });

}


function saveBook(book) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            STORE_NAME,
            "readwrite"
        );

        const store = transaction.objectStore(STORE_NAME);

        const request = store.add(book);

        request.onsuccess = () => resolve(request.result);

        request.onerror = () => reject(request.error);

    });

}


/* UPDATE AN EXISTING BOOK */

function updateBook(book) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            STORE_NAME,
            "readwrite"
        );

        const store = transaction.objectStore(STORE_NAME);

        const request = store.put(book);

        request.onsuccess = () => resolve(request.result);

        request.onerror = () => reject(request.error);

    });

}


/* DELETE A BOOK */

function deleteBookFromDatabase(id) {

    return new Promise((resolve, reject) => {

        const transaction = db.transaction(
            STORE_NAME,
            "readwrite"
        );

        const store = transaction.objectStore(STORE_NAME);

        const request = store.delete(id);

        request.onsuccess = () => resolve();

        request.onerror = () => reject(request.error);

    });

}


/* 4. HTML ELEMENT REFERENCES */

const bookGrid = document.getElementById("book-grid");

const searchInput = document.getElementById("search-input");

const sortSelect = document.getElementById("sort-select");

const emptyState = document.getElementById("empty-state");

const modal = document.getElementById("book-modal");

const importButton = document.getElementById("import-btn");

const fileInput = document.getElementById("book-file-input");


/* 5. APPLICATION STATE */

let books = [];

let activeFilter = "All";
let activePage = "all";

let searchTerm = "";
let sortBy = "title";


/* 6. HELPER FUNCTIONS */

const STATUS_LABELS = {
    wishlist: "Want to Read",
    reading: "Currently Reading",
    finished: "Finished"
};

function getTitleFromFilename(filename) {

    return filename
        .replace(/\.(epub|pdf)$/i, "")
        .replace(/[_-]+/g, " ")
        .trim();

}


function getFileFormat(filename) {

    return filename.toLowerCase().endsWith(".epub")
        ? "EPUB"
        : "PDF";

}


function formatFileSize(bytes) {

    if (bytes < 1024 * 1024) {
        return (bytes / 1024).toFixed(1) + " KB";
    }

    return (bytes / (1024 * 1024)).toFixed(2) + " MB";

}


/* =====================================
   EPUB METADATA EXTRACTION
===================================== */

function getXmlText(xml, tagName) {
    const elements = xml.getElementsByTagNameNS("*", tagName);

    return elements.length
        ? elements[0].textContent.trim()
        : "";
}


function resolveZipPath(basePath, relativePath) {
    const parts = basePath.split("/");
    parts.pop();

    for (const part of relativePath.split("/")) {
        if (part === "..") {
            parts.pop();
        } else if (part !== "." && part !== "") {
            parts.push(part);
        }
    }

    return parts.join("/");
}


async function extractEpubMetadata(file) {
    const metadata = {};

    try {
        const zip = await JSZip.loadAsync(file);

        // Locate the EPUB package document.
        const containerFile = zip.file("META-INF/container.xml");

        if (!containerFile) return metadata;

        const containerText = await containerFile.async("text");
        const containerXml = new DOMParser().parseFromString(
            containerText,
            "application/xml"
        );

        const rootfile = containerXml.getElementsByTagNameNS(
            "*",
            "rootfile"
        )[0];

        if (!rootfile) return metadata;

        const opfPath = rootfile.getAttribute("full-path");
        const opfFile = zip.file(opfPath);

        if (!opfFile) return metadata;

        const opfText = await opfFile.async("text");
        const opfXml = new DOMParser().parseFromString(
            opfText,
            "application/xml"
        );

        // Basic metadata.
        metadata.title = getXmlText(opfXml, "title");
        metadata.author = getXmlText(opfXml, "creator");
        metadata.publisher = getXmlText(opfXml, "publisher");
        metadata.language = getXmlText(opfXml, "language");

        const date = getXmlText(opfXml, "date");
        const yearMatch = date.match(/\d{4}/);

        metadata.year = yearMatch
            ? Number(yearMatch[0])
            : null;

        // Try to identify an ISBN.
        const identifiers = opfXml.getElementsByTagNameNS(
            "*",
            "identifier"
        );

        for (const identifier of identifiers) {
            const value = identifier.textContent.trim();

            if (/^(97[89])?\d{9}[\dX]$/i.test(value.replace(/[-\s]/g, ""))) {
                metadata.isbn = value;
                break;
            }
        }

        // Locate the cover image.
        const manifestItems = Array.from(
            opfXml.getElementsByTagNameNS("*", "item")
        );

        const coverMeta = Array.from(
            opfXml.getElementsByTagNameNS("*", "meta")
        ).find(item =>
            item.getAttribute("name") === "cover"
        );

        let coverItem = null;

        if (coverMeta) {
            const coverId = coverMeta.getAttribute("content");

            coverItem = manifestItems.find(item =>
                item.getAttribute("id") === coverId
            );
        }

        // EPUB 3 cover-image convention.
        if (!coverItem) {
            coverItem = manifestItems.find(item =>
                item.getAttribute("properties")
                    ?.split(/\s+/)
                    .includes("cover-image")
            );
        }

        if (coverItem) {
            const coverHref = coverItem.getAttribute("href");
            const coverPath = resolveZipPath(opfPath, coverHref);
            const coverFile = zip.file(coverPath);

            if (coverFile) {
                const mimeType =
                    coverItem.getAttribute("media-type") ||
                    "image/jpeg";

                metadata.cover = await coverFile.async("blob");

                // Preserve the image's MIME type.
                metadata.cover = new Blob(
                    [metadata.cover],
                    { type: mimeType }
                );
            }
        }

    } catch (error) {
        console.warn("EPUB metadata extraction failed:", error);
    }

    return metadata;
}


/* =====================================
   PDF METADATA EXTRACTION
===================================== */

async function extractPdfMetadata(file) {

    const metadata = {};

    let pdf;
    let loadingTask;

    try {

        // Load the PDF.
        const data = new Uint8Array(await file.arrayBuffer());

        loadingTask = pdfjsLib.getDocument({
            data: data
        });

        pdf = await loadingTask.promise;


        // Extract embedded document information.
        const result = await pdf.getMetadata();

        const info = result.info || {};

        metadata.title = info.Title || "";
        metadata.author = info.Author || "";

        metadata.description = info.Subject || "";


        // Look for an XMP publication date.
        if (result.metadata) {

            const xmpDate = result.metadata.get("dc:date");

            if (xmpDate) {

                const dateMatch = String(xmpDate).match(/\d{4}/);

                if (dateMatch) {
                    metadata.year = Number(dateMatch[0]);
                }

            }

        }


        // Generate a cover from the first page.
        const page = await pdf.getPage(1);

        const originalViewport = page.getViewport({
            scale: 1
        });

        const scale = Math.min(
            1.5,
            600 / originalViewport.width
        );

        const viewport = page.getViewport({
            scale: scale
        });

        const canvas = document.createElement("canvas");

        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);

        const context = canvas.getContext("2d");

        await page.render({
            canvas: canvas,
            canvasContext: context,
            viewport: viewport
        }).promise;


        // Convert first page into a JPEG Blob.
        metadata.cover = await new Promise(resolve => {

            canvas.toBlob(
                blob => resolve(blob),
                "image/jpeg",
                0.85
            );

        });

        page.cleanup();

        canvas.width = 0;
        canvas.height = 0;


    } catch (error) {

        console.warn("PDF extraction failed:", error);

    } finally {

        // Clean up the PDF document.
        if (pdf) {
            await pdf.cleanup();
        }

        // Destroy the loading task, not the PDF document.
        if (loadingTask) {
            await loadingTask.destroy();
        }

    }

    return metadata;
}



function createFingerprint(file) {

    return [
        file.name,
        file.size,
        file.lastModified
    ].join("_");

}


/* 7. IMPORT BOOKS */

async function importBooks(files) {

    let imported = 0;
    let duplicates = 0;
    let unsupported = 0;

    for (const file of files) {

        const filename = file.name.toLowerCase();

        const supported =
            filename.endsWith(".epub") ||
            filename.endsWith(".pdf");

        if (!supported) {
            unsupported++;
            continue;
        }

        const fingerprint = createFingerprint(file);

        const alreadyExists = books.some(book =>
            book.fingerprint === fingerprint
        );

        if (alreadyExists) {
            duplicates++;
            continue;
        }

        // Extract metadata automatically.
let extractedMetadata = {};

if (filename.endsWith(".epub")) {

    extractedMetadata = await extractEpubMetadata(file);

} else if (filename.endsWith(".pdf")) {

    extractedMetadata = await extractPdfMetadata(file);

}
        
    
const book = {

    title:
        extractedMetadata.title ||
        getTitleFromFilename(file.name),

    author:
        extractedMetadata.author ||
        "Unknown Author",

    publisher:
        extractedMetadata.publisher || "",

    language:
        extractedMetadata.language || "",

    year:
        extractedMetadata.year || null,

    isbn:
        extractedMetadata.isbn || "",

    genre: "Uncategorised",

    status: "wishlist",

    rating: 0,

    description:
        extractedMetadata.description ||
        "No description available yet.",

    format: getFileFormat(file.name),

    filename: file.name,

    fileSize: file.size,

    fileSizeLabel: formatFileSize(file.size),

    fingerprint: fingerprint,

    file: file,

    // EPUB: embedded cover.
    // PDF: generated first-page preview.
    cover: extractedMetadata.cover || null,

    importedAt: new Date().toISOString()

};



        try {

            const id = await saveBook(book);

            book.id = id;

            books.push(book);

            imported++;

        }
        catch (error) {

            console.error("Import failed:", error);

        }

    }

    renderBooks();
    updateStatistics();

    notify(
        `Import complete!\n\n` +
        `Imported: ${imported}\n` +
        `Duplicates: ${duplicates}\n` +
        `Unsupported: ${unsupported}`
    );

}


/* 8. UPDATE STATISTICS */

function updateStatistics() {

    document.getElementById("total-books").textContent =
        books.length;

    document.getElementById("reading-count").textContent =
        books.filter(book => book.status === "reading").length;

    document.getElementById("finished-count").textContent =
        books.filter(book => book.status === "finished").length;

}


/* 9. CREATE BOOK CARD WITH COVER SUPPORT */

let cardCoverUrls = [];

function createBookCard(book) {

    const card = document.createElement("article");

    card.className = "book-card";

    const cover = document.createElement("div");

    cover.className = "book-cover";

    if (book.cover instanceof Blob) {

        const imageUrl = URL.createObjectURL(book.cover);

        cardCoverUrls.push(imageUrl);

        const image = document.createElement("img");

        image.src = imageUrl;
        image.alt = `Cover of ${book.title}`;

        image.style.width = "100%";
        image.style.height = "100%";
        image.style.objectFit = "cover";

        cover.appendChild(image);

    } else {

        cover.style.background =
            "linear-gradient(145deg, #62533b, #292219)";

        cover.style.color = "#eee0bc";

        const title = document.createElement("div");

        title.className = "cover-title";
        title.textContent = book.title;

        const author = document.createElement("div");

        author.className = "cover-author";
        author.textContent = book.author;

        const decoration = document.createElement("div");

        decoration.className = "cover-decoration";
        decoration.textContent = "✦";

        cover.append(decoration, title, author);

    }

    const bookTitle = document.createElement("h3");

    bookTitle.className = "book-title";
    bookTitle.textContent = book.title;

    const bookAuthor = document.createElement("p");

    bookAuthor.className = "book-author";
    bookAuthor.textContent = book.author;

    card.append(cover, bookTitle, bookAuthor);

    card.addEventListener("click", () => {
        openBookDetails(book.id);
    });

    return card;

}


/* 10. RENDER BOOKS */

function renderBooks() {

    bookGrid.innerHTML = "";
    cardCoverUrls.forEach(url => URL.revokeObjectURL(url));
    cardCoverUrls = [];

    let filteredBooks = [...books];


    // Search

    if (searchTerm) {

        filteredBooks = filteredBooks.filter(book => {

            return (
                book.title.toLowerCase().includes(searchTerm) ||
                book.author.toLowerCase().includes(searchTerm)
            );

        });

    }


    // Genre filter

    if (activeFilter !== "All") {

        filteredBooks = filteredBooks.filter(book =>
            book.genre === activeFilter
        );

    }


    // Sidebar navigation

    if (["reading", "finished", "wishlist"].includes(activePage)) {

        filteredBooks = filteredBooks.filter(book =>
            book.status === activePage
        );

    }
    else if (!["all", "settings"].includes(activePage)) {

        filteredBooks = filteredBooks.filter(book =>
            book.genre === activePage
        );

    }


    // Sorting

    filteredBooks.sort((a, b) => {

        if (sortBy === "author") {
            return a.author.localeCompare(b.author);
        }

        if (sortBy === "year") {
            return (a.year || 0) - (b.year || 0);
        }

        return a.title.localeCompare(b.title);

    });


    // Display

    filteredBooks.forEach(book => {

        bookGrid.appendChild(createBookCard(book));

    });


    emptyState.hidden = filteredBooks.length !== 0;

    document.getElementById("book-count").textContent =
        `${filteredBooks.length} BOOKS`;

}



/* 11. BOOK DETAILS */

let selectedBookId = null;
let modalCoverUrl = null;


function openBookDetails(bookId) {

    const book = books.find(item => item.id === bookId);

    if (!book) return;

    selectedBookId = bookId;

    // Show Read Book only for EPUB files.
    const readButton = document.getElementById("read-book-btn");

    readButton.hidden = !(
        book.format === "EPUB" &&
        book.file instanceof Blob
    );

    // Show Read PDF only for available PDF files.
    const readPdfButton = document.getElementById("read-pdf-btn");

    readPdfButton.hidden = !(
        book.format === "PDF" &&
        book.file instanceof Blob
    );

    document.getElementById("book-view").hidden = false;

    document.getElementById("edit-book-form").hidden = true;

    document.getElementById("modal-title").textContent =
        book.title;

    document.getElementById("modal-author").textContent =
        book.author;

    document.getElementById("modal-genre").textContent =
        book.genre;

    document.getElementById("modal-year").textContent =
        book.year || "Publication year unknown";

    document.getElementById("modal-description").textContent =
        book.description || "No description available.";

    document.getElementById("modal-publisher").textContent =
        book.publisher || "Unknown";

    document.getElementById("modal-isbn").textContent =
        book.isbn || "Not provided";

    document.getElementById("modal-language").textContent =
        book.language || "Unknown";

    document.getElementById("modal-format").textContent =
        book.format || "Unknown";

    document.getElementById("modal-size").textContent =
        book.fileSizeLabel || "Unknown";

    document.getElementById("modal-status").textContent =
        STATUS_LABELS[book.status] || "Want to Read";

    document.getElementById("modal-rating").textContent =
        book.rating
            ? "★".repeat(book.rating)
            : "Not rated";


    const cover = document.getElementById("modal-cover");

    if (modalCoverUrl) {
        URL.revokeObjectURL(modalCoverUrl);
        modalCoverUrl = null;
    }

    cover.innerHTML = "";

    if (book.cover instanceof Blob) {

        modalCoverUrl = URL.createObjectURL(book.cover);

        const image = document.createElement("img");

        image.src = modalCoverUrl;
        image.alt = `Cover of ${book.title}`;

        image.style.width = "100%";
        image.style.height = "100%";
        image.style.objectFit = "cover";

        cover.appendChild(image);

    } else {

        cover.style.background =
            "linear-gradient(145deg, #62533b, #292219)";

        const title = document.createElement("div");

        title.className = "cover-title";
        title.textContent = book.title;

        cover.appendChild(title);

    }

    modal.hidden = false;

}


/* 12. CLOSE MODAL */


function closeModal() {

    modal.hidden = true;

    document.getElementById("book-view").hidden = false;

    document.getElementById("edit-book-form").hidden = true;

    // Reset the editing form
    document.getElementById("edit-book-form").reset();

    // Release temporary cover image
    if (modalCoverUrl) {
        URL.revokeObjectURL(modalCoverUrl);
        modalCoverUrl = null;
    }

}
// CLOSE BUTTON EVENT
document.getElementById("close-modal")
    .addEventListener("click", closeModal);


/* 13. SEARCH */

searchInput.addEventListener("input", event => {

    searchTerm = event.target.value.toLowerCase();

    renderBooks();

});


/* 14. SORTING */

sortSelect.addEventListener("change", event => {

    sortBy = event.target.value;

    renderBooks();

});


/* 15. GENRE FILTERS */

document.querySelectorAll(".filter-btn").forEach(button => {

    button.addEventListener("click", () => {

        document.querySelectorAll(".filter-btn")
            .forEach(item => item.classList.remove("active"));

        button.classList.add("active");

        activeFilter = button.dataset.filter;

        renderBooks();

    });

});


/* 16. SIDEBAR NAVIGATION */

document.querySelectorAll(".nav-item").forEach(button => {

    button.addEventListener("click", () => {

        const page = button.dataset.page;

        if (!page) return;

        activePage = page;

        document.querySelectorAll(".nav-item")
            .forEach(item => item.classList.remove("active"));

        button.classList.add("active");

        const titles = {

            all: "Your Bookshelf",
            reading: "Currently Reading",
            finished: "Finished Books",
            wishlist: "Want to Read",
            settings: "Settings"

        };

        document.getElementById("section-title").textContent =
            titles[page] || page;

        activeFilter = "All";

        document.querySelectorAll(".filter-btn")
            .forEach(item => item.classList.remove("active"));

        document.querySelector('[data-filter="All"]')
            .classList.add("active");

        renderBooks();

        const showSettings = page === "settings";
        document.querySelector(".bookshelf-section").hidden = showSettings;
        document.getElementById("settings-section").hidden = !showSettings;
        if (showSettings) refreshSettings();

    });

});


/* 17. IMPORT BUTTON */

importButton.addEventListener("click", () => {

    fileInput.click();

});

fileInput.addEventListener("change", async event => {

    const files = Array.from(event.target.files);

    if (files.length > 0) {

        await importBooks(files);
        requestPersistence();

    }

    // Allows selecting the same file again later

    fileInput.value = "";

});



/* =====================================
   READER TOOLBAR VISIBILITY
===================================== */

const readerScreen = document.querySelector(".reader-screen");

let toolbarTimeout;

function showReaderControls() {
    readerScreen.classList.add("controls-visible");

    clearTimeout(toolbarTimeout);

    toolbarTimeout = setTimeout(() => {
        readerScreen.classList.remove("controls-visible");
    }, 3000);
}

document.getElementById("reader-overlay")
    .addEventListener("mousemove", event => {

        const screenHeight = window.innerHeight;

        // Show controls near the top or bottom edges.
        if (
            event.clientY < 100 ||
            event.clientY > screenHeight - 100
        ) {
            showReaderControls();
        }
    });

document.getElementById("reader-overlay")
    .addEventListener("click", event => {

        // Clicking outside the EPUB iframe reveals controls.
        if (
            event.target === document.getElementById("reader-overlay") ||
            event.target === readerScreen ||
            event.target === document.querySelector(".reader-content")
        ) {
            showReaderControls();
        }
    });

// Keep controls visible while the pointer is over them.
readerScreen.querySelectorAll(
    ".reader-header, .reader-toolbar, .reader-footer"
).forEach(control => {

    control.addEventListener("mouseenter", () => {
        clearTimeout(toolbarTimeout);
        readerScreen.classList.add("controls-visible");
    });

    control.addEventListener("mouseleave", () => {
        if (!window.matchMedia("(hover: none)").matches) showReaderControls();
    });
});


/* 18. START APPLICATION */

async function startApplication() {

    try {

        db = await openDatabase();

        books = await getAllBooks();

        updateStatistics();

        renderBooks();

        console.log("Private Library database connected.");

    }
    catch (error) {

        console.error("Database error:", error);

        notify(
            "Unable to open your library database. " +
            "Check the browser console for details."
        );

    }

}


/* =========================================
   BOOK EDITING
========================================= */


/* OPEN EDIT FORM */

document.getElementById("edit-book-btn")
    .addEventListener("click", () => {

        const book = books.find(
            item => item.id === selectedBookId
        );

        if (!book) return;

        document.getElementById("book-view").hidden = true;

        const form = document.getElementById("edit-book-form");

        form.hidden = false;


        // Populate existing information

        document.getElementById("edit-title").value =
            book.title || "";

        document.getElementById("edit-subtitle").value =
            book.subtitle || "";

        document.getElementById("edit-author").value =
            book.author || "";

        document.getElementById("edit-publisher").value =
            book.publisher || "";

        document.getElementById("edit-year").value =
            book.year ?? "";

        document.getElementById("edit-isbn").value =
            book.isbn || "";

        document.getElementById("edit-language").value =
            book.language || "";

        document.getElementById("edit-genre").value =
            book.genre || "Uncategorised";

        document.getElementById("edit-status").value =
            book.status || "wishlist";

        document.getElementById("edit-rating").value =
            String(book.rating || 0);

        document.getElementById("edit-tags").value =
            (book.tags || []).join(", ");

        document.getElementById("edit-description").value =
            book.description || "";

        document.getElementById("edit-cover").value = "";

    });


/* CANCEL EDITING */

document.getElementById("cancel-edit")
    .addEventListener("click", () => {

        document.getElementById("edit-book-form").hidden = true;

        document.getElementById("book-view").hidden = false;

    });


/* SAVE EDITED BOOK */

document.getElementById("edit-book-form")
    .addEventListener("submit", async event => {

        event.preventDefault();

        const book = books.find(
            item => item.id === selectedBookId
        );

        if (!book) return;


        const yearInput =
            document.getElementById("edit-year").value;

        const coverInput =
            document.getElementById("edit-cover");

        const newCover = coverInput.files[0];


        // Validate cover

        if (newCover) {

            const allowedTypes = [
                "image/jpeg",
                "image/png",
                "image/webp"
            ];

            if (!allowedTypes.includes(newCover.type)) {

                notify("Please select a JPG, PNG or WebP image.");

                return;

            }

            if (newCover.size > 5 * 1024 * 1024) {

                notify("Cover image must be smaller than 5 MB.");

                return;

            }

        }


        // Update metadata

        book.title =
            document.getElementById("edit-title").value.trim();

        book.subtitle =
            document.getElementById("edit-subtitle").value.trim();

        book.author =
            document.getElementById("edit-author").value.trim();

        book.publisher =
            document.getElementById("edit-publisher").value.trim();

        book.year =
            yearInput === "" ? null : Number(yearInput);

        book.isbn =
            document.getElementById("edit-isbn").value.trim();

        book.language =
            document.getElementById("edit-language").value.trim();

        book.genre =
            document.getElementById("edit-genre").value;

        book.status =
            document.getElementById("edit-status").value;

        book.rating =
            Number(document.getElementById("edit-rating").value);

        book.tags =
            document.getElementById("edit-tags").value
                .split(",")
                .map(tag => tag.trim())
                .filter(Boolean);

        book.description =
            document.getElementById("edit-description").value.trim();


        // Replace cover only if a new one was selected

        if (newCover) {

            book.cover = newCover;

        }


        try {

            await updateBook(book);

            renderBooks();

            updateStatistics();

            openBookDetails(book.id);

            notify("Book details saved successfully.");

        }
        catch (error) {

            console.error(error);

            notify("Unable to save book details.");

        }

    });


/* DELETE BOOK */

document.getElementById("delete-book-btn")
    .addEventListener("click", async () => {

        const book = books.find(
            item => item.id === selectedBookId
        );

        if (!book) return;

        const confirmed = confirm(
            `Are you sure you want to delete "${book.title}"?\n\n` +
            "This will remove the book and its stored file from this library."
        );

        if (!confirmed) return;

        try {

            await deleteBookFromDatabase(book.id);

            books = books.filter(
                item => item.id !== book.id
            );

            closeModal();

            renderBooks();

            updateStatistics();

            notify("Book deleted successfully.");

        }
        catch (error) {

            console.error(error);

            notify("Unable to delete this book.");

        }

    });

    
/* =====================================
   LIBRARY BACKUP & RESTORE
===================================== */


/* 1. CREATE LIBRARY BACKUP */

async function createLibraryBackup() {

    try {

        const zip = new JSZip();

        const backupBooks = [];

        for (const book of books) {

            // Copy metadata without embedding Blobs in JSON.
            const {
                file,
                cover,
                ...bookMetadata
            } = book;

            const safeName = (book.filename || "book")
                .replace(/[\\/:*?"<>|]/g, "_");

            const backupRecord = {
                ...bookMetadata,
                filePath: null,
                fileType: file?.type || "",
                coverPath: null,
                coverType: cover?.type || ""
            };


            // Store original EPUB/PDF.
            if (file instanceof Blob) {

                const filePath =
                    `books/${book.id}_${safeName}`;

                zip.file(filePath, file);

                backupRecord.filePath = filePath;

            }


            // Store cover image.
            if (cover instanceof Blob) {

                const coverPath =
                    `covers/${book.id}_cover`;

                zip.file(coverPath, cover);

                backupRecord.coverPath = coverPath;

            }

            backupBooks.push(backupRecord);

        }


        // Create backup manifest.
        const manifest = {

            application: "The Private Library",

            backupVersion: 1,

            createdAt: new Date().toISOString(),

            totalBooks: backupBooks.length,

            books: backupBooks

        };


        zip.file(
            "library.json",
            JSON.stringify(manifest, null, 2)
        );


        // Generate ZIP.
        const backupBlob = await zip.generateAsync({

            type: "blob",

            compression: "DEFLATE",

            compressionOptions: {
                level: 6
            }

        });


        // Download backup.
        const url = URL.createObjectURL(backupBlob);

        const link = document.createElement("a");

        link.href = url;

        link.download =
            `PrivateLibrary-Backup-${new Date()
                .toISOString()
                .slice(0, 10)}.zip`;

        document.body.appendChild(link);

        link.click();

        link.remove();

        URL.revokeObjectURL(url);


        notify(
            `Backup created successfully!\n\n` +
            `Books backed up: ${backupBooks.length}`
        );


    } catch (error) {

        console.error("Backup failed:", error);

        notify("Unable to create library backup.");

    }

}


/* 2. RESTORE LIBRARY BACKUP */

async function restoreLibraryBackup(file) {

    try {

        // Read the ZIP archive.
        const zip = await JSZip.loadAsync(file);

        const manifestFile = zip.file("library.json");

        if (!manifestFile) {

            throw new Error("Invalid backup: library.json missing.");

        }


        const manifestText = await manifestFile.async("text");

        const manifest = JSON.parse(manifestText);


        // Validate backup.
        if (
            manifest.application !== "The Private Library" ||
            manifest.backupVersion !== 1 ||
            !Array.isArray(manifest.books)
        ) {

            throw new Error("Unsupported or invalid backup.");

        }


        if (manifest.books.length !== manifest.totalBooks) {

            throw new Error("Backup book count does not match.");

        }


        // Prepare restored records before modifying IndexedDB.
        const restoredBooks = [];

        const restoredIds = new Set();

        for (const record of manifest.books) {

            if (
                !Number.isSafeInteger(record.id) ||
                record.id < 1 ||
                restoredIds.has(record.id) ||
                typeof record.title !== "string"
            ) {

                throw new Error("Invalid book record in backup.");

            }

            restoredIds.add(record.id);


            const book = { ...record };

            const filePath = book.filePath;
            const coverPath = book.coverPath;

            delete book.filePath;
            delete book.fileType;
            delete book.coverPath;
            delete book.coverType;


            // Restore original book file.
            if (filePath) {

                const archivedFile = zip.file(filePath);

                if (!archivedFile) {

                    throw new Error(
                        `Missing book file: ${filePath}`
                    );

                }

                const fileBlob = await archivedFile.async("blob");

                book.file = new Blob(
                    [fileBlob],
                    { type: record.fileType || "" }
                );

            } else {

                book.file = null;

            }


            // Restore cover image.
            if (coverPath) {

                const archivedCover = zip.file(coverPath);

                if (!archivedCover) {

                    throw new Error(
                        `Missing cover: ${coverPath}`
                    );

                }

                const coverBlob = await archivedCover.async("blob");

                book.cover = new Blob(
                    [coverBlob],
                    { type: record.coverType || "" }
                );

            } else {

                book.cover = null;

            }


            restoredBooks.push(book);

        }


        // Replace the existing IndexedDB collection.
        await new Promise((resolve, reject) => {

            const transaction = db.transaction(
                STORE_NAME,
                "readwrite"
            );

            const store = transaction.objectStore(STORE_NAME);

            store.clear();

            restoredBooks.forEach(book => {

                store.put(book);

            });

            transaction.oncomplete = () => resolve();

            transaction.onerror = () => reject(transaction.error);

            transaction.onabort = () => reject(
                transaction.error || new Error("Restore aborted.")
            );

        });


        // Refresh application data.
        books = await getAllBooks();

        renderBooks();

        updateStatistics();


        notify(
            `Library restored successfully!\n\n` +
            `Books restored: ${books.length}`
        );


    } catch (error) {

        console.error("Restore failed:", error);

        notify(
            "Unable to restore library.\n\n" +
            error.message
        );

    }

}


/* 3. BACKUP BUTTON */

document.getElementById("backup-btn")
    .addEventListener("click", createLibraryBackup);


/* 4. RESTORE BUTTON */

const backupFileInput =
    document.getElementById("backup-file-input");


document.getElementById("restore-btn")
    .addEventListener("click", () => {

        backupFileInput.click();

    });


backupFileInput.addEventListener("change", async event => {

    const file = event.target.files[0];

    if (!file) return;


    const confirmed = confirm(

        "WARNING: Restoring a backup will replace " +
        "your current library.\n\n" +

        "Make sure you have backed up your current " +
        "collection before continuing.\n\n" +

        "Do you want to proceed?"

    );


    if (confirmed) {

        await restoreLibraryBackup(file);

    }


    // Allow selecting the same backup again.
    backupFileInput.value = "";

});



/* =====================================
   EPUB CFI COMPARISON
===================================== */

function compareEpubCfi(firstCfi, secondCfi) {

    const firstParts = firstCfi.match(/\d+|!/g) || [];
    const secondParts = secondCfi.match(/\d+|!/g) || [];

    const length = Math.min(firstParts.length, secondParts.length);

    for (let i = 0; i < length; i++) {

        if (firstParts[i] === "!") continue;
        if (secondParts[i] === "!") continue;

        const firstNumber = Number(firstParts[i]);
        const secondNumber = Number(secondParts[i]);

        if (firstNumber < secondNumber) return -1;
        if (firstNumber > secondNumber) return 1;
    }

    if (firstParts.length < secondParts.length) return -1;
    if (firstParts.length > secondParts.length) return 1;

    return 0;
}



/* =====================================
   EPUB READING ENGINE
===================================== */

let activeEpub = null;
let activeRendition = null;

// Bookmark state
let activeBookmarks = [];

let activeReaderBookId = null;

let readerFontSize = 100;

// Reading progress
let progressSaveTimeout = null;
let lastSavedCfi = null;
let pendingReadingCfi = null;


/* =====================================
   PDF READING ENGINE
===================================== */

let activePdf = null;
let activePdfPage = 1;
let activePdfRenderTask = null;

let pdfZoom = 1;
let pdfLastRenderedPage = 0;
let pdfFitWidth = true;
let pdfControlsTimeout = null;

let activePdfBookId = null;
let pdfProgressSaveTimeout = null;
let pendingPdfPage = null;


/* OPEN PDF READER */

async function openPdfReader(bookId) {

    const book = books.find(item => item.id === bookId);

    if (!book || !(book.file instanceof Blob)) {
        notify("The original PDF file is unavailable.");
        return;
    }

    activePdfBookId = bookId;
    closeModal();

    const overlay =
        document.getElementById("pdf-reader-overlay");

    const loading =
        document.getElementById("pdf-reader-loading");

    overlay.hidden = false;

    document.getElementById("pdf-reader-title").textContent =
        book.title;

    document.getElementById("pdf-page-status").textContent =
        "Loading PDF...";

    loading.hidden = false;

    activePdfPage = 1;

    pdfZoom = 1;
pdfFitWidth = true;

document.getElementById("pdf-reader-theme").value = "dark";
pdfLastRenderedPage = 0;
document.getElementById("pdf-bookmarks-panel").hidden = true;

document.getElementById("pdf-reader-content")
    .style.background = "#303532";

showPdfControls();

    try {

        // Close any previously opened PDF.
        if (activePdf) {
            await activePdf.destroy();
            activePdf = null;
        }

        // Load the PDF stored in IndexedDB.
        const data = new Uint8Array(
            await book.file.arrayBuffer()
        );

        const loadingTask = pdfjsLib.getDocument({
            data: data
        });

        activePdf = await loadingTask.promise;

// Restore the last-read page, if available.
const savedPage = Number(book.lastReadPage) || 1;

activePdfPage = Math.min(
    Math.max(savedPage, 1),
    activePdf.numPages
);

loading.hidden = true;

await renderPdfPage(activePdfPage);

    } catch (error) {

        console.error("PDF reader error:", error);

        loading.hidden = true;

        document.getElementById("pdf-page-status").textContent =
            "Unable to open this PDF.";

        notify(
            "Unable to open this PDF.\n\n" +
            error.message
        );

    }

}


/* RENDER PDF PAGE */

async function renderPdfPage(pageNumber) {

    if (!activePdf) return;

    if (activePdfRenderTask) {
        activePdfRenderTask.cancel();
        activePdfRenderTask = null;
    }

    const page = await activePdf.getPage(pageNumber);

    const canvas = document.getElementById("pdf-page-canvas");
    const context = canvas.getContext("2d");

    const container =
        document.getElementById("pdf-reader-content");

    if (pageNumber !== pdfLastRenderedPage) {
        container.scrollTop = 0;
        pdfLastRenderedPage = pageNumber;
    }

    const baseViewport = page.getViewport({ scale: 1 });

    let scale = pdfZoom;

    if (pdfFitWidth) {

        const availableWidth = Math.min(
            container.clientWidth - 40,
            1100
        );

        scale = Math.min(
            availableWidth / baseViewport.width,
            2
        );

    }

    const viewport = page.getViewport({ scale });

    const outputScale = window.devicePixelRatio || 1;

    canvas.width = Math.floor(viewport.width * outputScale);
    canvas.height = Math.floor(viewport.height * outputScale);

    canvas.style.width = `${viewport.width}px`;
    canvas.style.height = `${viewport.height}px`;

    activePdfRenderTask = page.render({
        canvasContext: context,
        viewport: viewport,
        transform: outputScale !== 1
            ? [outputScale, 0, 0, outputScale, 0, 0]
            : null
    });

    try {

        await activePdfRenderTask.promise;

    } catch (error) {

        if (error.name === "RenderingCancelledException") {
            return;
        }

        throw error;

    } finally {

        activePdfRenderTask = null;

    }

    if (!activePdf) return;

    document.getElementById("pdf-page-status").textContent =
        `Page ${pageNumber} of ${activePdf.numPages}`;

    document.getElementById("pdf-prev-page").disabled =
        pageNumber <= 1;

    document.getElementById("pdf-next-page").disabled =
        pageNumber >= activePdf.numPages;

    document.getElementById("pdf-zoom-label").textContent =
        pdfFitWidth ? "Fit" : `${Math.round(pdfZoom * 100)}%`;

    // Save the current reading position.
pendingPdfPage = pageNumber;

if (pdfProgressSaveTimeout) {
    clearTimeout(pdfProgressSaveTimeout);
}

const bookIdToSave = activePdfBookId;

pdfProgressSaveTimeout = setTimeout(async () => {

    if (!bookIdToSave || !pendingPdfPage) return;

    const currentBook = books.find(
        item => item.id === bookIdToSave
    );

    if (!currentBook) return;

    const pageToSave = pendingPdfPage;

    currentBook.lastReadPage = pageToSave;
    currentBook.lastReadAt = new Date().toISOString();

    await updateBook(currentBook);

    if (pendingPdfPage === pageToSave) {
        pendingPdfPage = null;
    }

    pdfProgressSaveTimeout = null;

}, 700);

}


/* CLOSE PDF READER */

function closePdfReader() {

    const overlay =
        document.getElementById("pdf-reader-overlay");

    // Hide immediately.
    overlay.hidden = true;

    // Flush any pending reading progress save.
if (pdfProgressSaveTimeout) {
    clearTimeout(pdfProgressSaveTimeout);
    pdfProgressSaveTimeout = null;
}

if (activePdfBookId && pendingPdfPage) {

    const bookIdToSave = activePdfBookId;
    const pageToSave = pendingPdfPage;

    const currentBook = books.find(
        item => item.id === bookIdToSave
    );

    if (currentBook) {

        currentBook.lastReadPage = pageToSave;
        currentBook.lastReadAt = new Date().toISOString();

        updateBook(currentBook).catch(error => {
            console.error("PDF progress save error:", error);
        });

    }

    pendingPdfPage = null;

}

activePdfBookId = null;

    const canvas =
        document.getElementById("pdf-page-canvas");

    if (activePdfRenderTask) {
        activePdfRenderTask.cancel();
        activePdfRenderTask = null;
    }

    const oldPdf = activePdf;

    activePdf = null;
    activePdfPage = 1;

    canvas.width = 0;
    canvas.height = 0;

    if (oldPdf) {
        oldPdf.destroy().catch(error => {
            console.warn("PDF cleanup:", error);
        });
    }

    clearTimeout(pdfControlsTimeout);

    document.getElementById("pdf-reader-screen")
        .classList.remove("controls-visible");

}

/* PDF ZOOM */

document.getElementById("pdf-zoom-in")
    .addEventListener("click", async () => {

        pdfFitWidth = false;

        pdfZoom = Math.min(pdfZoom + 0.15, 3);

        await renderPdfPage(activePdfPage);

    });


document.getElementById("pdf-zoom-out")
    .addEventListener("click", async () => {

        pdfFitWidth = false;

        pdfZoom = Math.max(pdfZoom - 0.15, 0.4);

        await renderPdfPage(activePdfPage);

    });


document.getElementById("pdf-fit-width")
    .addEventListener("click", async () => {

        pdfFitWidth = true;

        await renderPdfPage(activePdfPage);

    });


/* PDF THEMES */

document.getElementById("pdf-reader-theme")
    .addEventListener("change", event => {

        const content =
            document.getElementById("pdf-reader-content");

        const themes = {
            dark: "#303532",
            light: "#e9e9e9",
            sepia: "#e8dcc3"
        };

        content.style.background =
            themes[event.target.value];

    });


/* PDF IMMERSIVE CONTROLS */

function showPdfControls() {

    const screen =
        document.getElementById("pdf-reader-screen");

    screen.classList.add("controls-visible");

    clearTimeout(pdfControlsTimeout);

    pdfControlsTimeout = setTimeout(() => {

        screen.classList.remove("controls-visible");

    }, 3000);

}


document.getElementById("pdf-reader-screen")
    .addEventListener("mousemove", event => {

        const nearTop = event.clientY < 145;
        const nearBottom = event.clientY > window.innerHeight - 90;

        if (nearTop || nearBottom) {
            showPdfControls();
        }

    });




/* PDF KEYBOARD NAVIGATION */

document.addEventListener("keydown", async event => {

    const overlay =
        document.getElementById("pdf-reader-overlay");

    if (overlay.hidden || !activePdf) return;

    if (event.key === "ArrowLeft") {

        event.preventDefault();

        if (activePdfPage > 1) {
            activePdfPage--;
            await renderPdfPage(activePdfPage);
        }

    }

    else if (event.key === "ArrowRight") {

        event.preventDefault();

        if (activePdfPage < activePdf.numPages) {
            activePdfPage++;
            await renderPdfPage(activePdfPage);
        }

    }

    else if (event.key === "Escape") {

        event.preventDefault();
        closePdfReader();

    }

});


/* PDF BUTTONS */

document.getElementById("close-pdf-reader")
    .addEventListener("click", closePdfReader);


document.getElementById("pdf-prev-page")
    .addEventListener("click", async () => {

        if (!activePdf || activePdfPage <= 1) return;

        activePdfPage--;

        await renderPdfPage(activePdfPage);

    });


document.getElementById("pdf-next-page")
    .addEventListener("click", async () => {

        if (!activePdf || activePdfPage >= activePdf.numPages) return;

        activePdfPage++;

        await renderPdfPage(activePdfPage);

    });

/* PDF READER BUTTON */

document.getElementById("read-pdf-btn")
    .addEventListener("click", () => {

        if (selectedBookId !== null) {
            openPdfReader(selectedBookId);
        }

    });


/* PDF BOOKMARKS */

function renderPdfBookmarks() {
    const list = document.getElementById("pdf-bookmarks-list");
    const book = books.find(item => item.id === activePdfBookId);
    const items = book && Array.isArray(book.pdfBookmarks) ? [...book.pdfBookmarks] : [];

    list.innerHTML = "";

    if (!items.length) {
        list.innerHTML = '<p class="no-bookmarks">No bookmarks saved yet.</p>';
        return;
    }

    items.sort((a, b) => a.page - b.page).forEach(bookmark => {
        const item = document.createElement("div");
        item.className = "pdf-bookmark-item";

        const title = document.createElement("strong");
        title.textContent = `Page ${bookmark.page}`;

        const note = document.createElement("p");
        note.textContent = bookmark.note || "No note";

        const date = document.createElement("p");
        date.textContent = new Date(bookmark.createdAt).toLocaleString();

        const goButton = document.createElement("button");
        goButton.textContent = "Go to page";
        goButton.addEventListener("click", async () => {
            document.getElementById("pdf-bookmarks-panel").hidden = true;
            if (!activePdf) return;
            activePdfPage = Math.min(Math.max(bookmark.page, 1), activePdf.numPages);
            await renderPdfPage(activePdfPage);
        });

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "Delete";
        deleteButton.addEventListener("click", async () => {
            const current = books.find(entry => entry.id === activePdfBookId);
            if (!current) return;
            current.pdfBookmarks = (current.pdfBookmarks || [])
                .filter(entry => entry.id !== bookmark.id);
            await updateBook(current);
            renderPdfBookmarks();
        });

        item.append(title, note, date, goButton, deleteButton);
        list.appendChild(item);
    });
}

document.getElementById("add-pdf-bookmark")
    .addEventListener("click", async () => {

        if (!activePdfBookId || !activePdf) return;

        const book = books.find(item => item.id === activePdfBookId);
        if (!book) return;

        const note = prompt(`Add a note for this bookmark (page ${activePdfPage}):`, "");
        if (note === null) return;

        if (!Array.isArray(book.pdfBookmarks)) book.pdfBookmarks = [];

        book.pdfBookmarks.push({
            id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()),
            page: activePdfPage,
            note: note.trim(),
            createdAt: new Date().toISOString()
        });

        try {
            await updateBook(book);
            notify(`Bookmarked page ${activePdfPage}.`);
            if (!document.getElementById("pdf-bookmarks-panel").hidden) {
                renderPdfBookmarks();
            }
        } catch (error) {
            console.error("PDF bookmark save failed:", error);
            notify("Unable to save bookmark.");
        }
    });

document.getElementById("show-pdf-bookmarks")
    .addEventListener("click", () => {
        const panel = document.getElementById("pdf-bookmarks-panel");
        renderPdfBookmarks();
        panel.hidden = !panel.hidden;
    });

document.getElementById("close-pdf-bookmarks")
    .addEventListener("click", () => {
        document.getElementById("pdf-bookmarks-panel").hidden = true;
    });


/* PDF TAP ZONES, SWIPE AND RESIZE */

let pdfTouchStart = null;
let pdfLastSwipeAt = 0;

async function pdfGoTo(delta) {
    if (!activePdf) return;
    const target = activePdfPage + delta;
    if (target < 1 || target > activePdf.numPages) return;
    activePdfPage = target;
    await renderPdfPage(activePdfPage);
}

function togglePdfControls() {
    const screen = document.getElementById("pdf-reader-screen");
    if (screen.classList.contains("controls-visible")) {
        clearTimeout(pdfControlsTimeout);
        screen.classList.remove("controls-visible");
    } else {
        showPdfControls();
        clearTimeout(pdfControlsTimeout);   // stay visible until tapped away
    }
}

const pdfContentArea = document.getElementById("pdf-reader-content");

pdfContentArea.addEventListener("click", event => {
    if (Date.now() - pdfLastSwipeAt < 400) return;
    if (event.target.closest("button, select, a")) return;

    const x = event.clientX;
    const width = window.innerWidth;

    if (pdfFitWidth && x < width * 0.25) pdfGoTo(-1);
    else if (pdfFitWidth && x > width * 0.75) pdfGoTo(1);
    else togglePdfControls();
});

pdfContentArea.addEventListener("touchstart", event => {
    pdfTouchStart = event.touches.length === 1
        ? { x: event.touches[0].clientX, y: event.touches[0].clientY }
        : null;
}, { passive: true });

pdfContentArea.addEventListener("touchend", event => {
    if (!pdfTouchStart || !pdfFitWidth) return;
    const touch = event.changedTouches[0];
    const dx = touch.clientX - pdfTouchStart.x;
    const dy = touch.clientY - pdfTouchStart.y;
    pdfTouchStart = null;

    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) {
        pdfLastSwipeAt = Date.now();
        pdfGoTo(dx < 0 ? 1 : -1);
    }
}, { passive: true });

let pdfResizeTimeout = null;

window.addEventListener("resize", () => {
    clearTimeout(pdfResizeTimeout);
    pdfResizeTimeout = setTimeout(() => {
        const overlay = document.getElementById("pdf-reader-overlay");
        if (!overlay.hidden && activePdf && pdfFitWidth) {
            renderPdfPage(activePdfPage);
        }
    }, 200);
});

/* =====================================
   BOOKMARK MANAGEMENT
===================================== */

async function saveBookmark(bookmark) {

    const book = books.find(
        item => item.id === activeReaderBookId
    );

    if (!book) return;

    if (!Array.isArray(book.bookmarks)) {
        book.bookmarks = [];
    }

    book.bookmarks.push(bookmark);

    try {

        await updateBook(book);

        activeBookmarks = book.bookmarks;

        renderBookmarks();

    } catch (error) {

        console.error("Bookmark save failed:", error);

        notify("Unable to save bookmark.");

    }
}


function renderBookmarks() {

    const list = document.getElementById("bookmarks-list");

    list.innerHTML = "";

    if (!activeBookmarks.length) {

        list.innerHTML =
            '<p class="no-bookmarks">No bookmarks saved yet.</p>';

        return;
    }

    activeBookmarks.forEach((bookmark, index) => {

        const item = document.createElement("div");

        item.className = "bookmark-item";

        const title = document.createElement("strong");
        title.textContent = bookmark.chapter || "Saved position";

        const note = document.createElement("p");
        note.textContent = bookmark.note || "No note";

        const date = document.createElement("p");
        date.textContent = new Date(bookmark.createdAt)
            .toLocaleString();

        const jumpButton = document.createElement("button");
        jumpButton.textContent = "Go to bookmark";

        jumpButton.addEventListener("click", () => {

            if (activeRendition) {
                activeRendition.display(bookmark.cfi);
            }

            document.getElementById("bookmarks-panel").hidden = true;

        });

        const deleteButton = document.createElement("button");
        deleteButton.textContent = "Delete";

        deleteButton.addEventListener("click", async () => {

            const book = books.find(
                item => item.id === activeReaderBookId
            );

            if (!book) return;

            book.bookmarks.splice(index, 1);

            await updateBook(book);

            activeBookmarks = book.bookmarks;

            renderBookmarks();

        });

        item.append(title, note, date, jumpButton, deleteButton);

        list.appendChild(item);

    });
}



/* =====================================
   BOOKMARK BUTTON
===================================== */

document.getElementById("add-bookmark-btn")
    .addEventListener("click", async () => {

        if (!activeReaderBookId || !activeRendition) return;

        const currentCfi = pendingReadingCfi || lastSavedCfi;

        if (!currentCfi) {
            notify("The current reading position is not available yet.");
            return;
        }

        const chapter = document.getElementById("reader-title")
            .textContent.trim();

        const note = prompt(
            `Add a note for this bookmark (${chapter}):`,
            ""
        );

        // Cancel means don't create a bookmark.
        if (note === null) return;

        const bookmark = {
            id: crypto.randomUUID(),
            cfi: currentCfi,
            chapter: chapter || "Saved position",
            note: note.trim(),
            createdAt: new Date().toISOString()
        };

        await saveBookmark(bookmark);
    });



/* =====================================
   BOOKMARKS PANEL CONTROLS
===================================== */

document.getElementById("show-bookmarks-btn")
    .addEventListener("click", () => {

        renderBookmarks();

        const panel = document.getElementById("bookmarks-panel");

        panel.hidden = !panel.hidden;
    });


document.getElementById("close-bookmarks")
    .addEventListener("click", () => {

        document.getElementById("bookmarks-panel").hidden = true;

    });


/* OPEN EPUB READER */

async function openEpubReader(bookId) {

    const book = books.find(item => item.id === bookId);

    if (!book || !(book.file instanceof Blob)) {
        notify("The original EPUB file is unavailable.");
        return;
    }

    // Close book details.
    closeModal();

    const readerOverlay =
        document.getElementById("reader-overlay");

    const viewer =
        document.getElementById("epub-viewer");

    const loading =
        document.getElementById("reader-loading");

    readerOverlay.hidden = false;

    document.getElementById("reader-title").textContent =
        book.title;

    document.getElementById("reader-status").textContent =
        "Loading book...";

    document.getElementById("reader-toc").innerHTML =
        '<option value="">Loading chapters...</option>';

    viewer.innerHTML = "";

    loading.hidden = false;

    activeReaderBookId = bookId;

    // Load this book's saved bookmarks.
activeBookmarks = Array.isArray(book.bookmarks)
    ? book.bookmarks
    : [];

renderBookmarks();

document.getElementById("bookmarks-panel").hidden = true;

    readerFontSize = 100;

    document.getElementById("font-size-label").textContent =
        "100%";

    try {

        // Clean up a previously opened EPUB.
        if (activeRendition) {
            activeRendition.destroy();
            activeRendition = null;
        }

        if (activeEpub) {
            activeEpub.destroy();
            activeEpub = null;
        }

        // Read the stored EPUB Blob.
        const arrayBuffer = await book.file.arrayBuffer();

        activeEpub = ePub(arrayBuffer);

        // Wait for EPUB structure to load.
        await activeEpub.ready;

        // Create the reading area.
        activeRendition = activeEpub.renderTo(
            "epub-viewer",
            {
                width: "100%",
                height: "100%",
                spread: "none",
                flow: "paginated"
            }
        );

        // Keyboard input from inside the EPUB iframe.
        activeRendition.on("keyup", handleReaderKeyboard);

        // Touch: tap zones + swipe.
        activeRendition.on("click", handleEpubTap);
        activeRendition.on("touchstart", handleEpubTouchStart);
        activeRendition.on("touchend", handleEpubTouchEnd);


        // Register reading themes.
        activeRendition.themes.register("light", {
            body: {
                background: "#ffffff",
                color: "#252525",
                fontFamily: "Georgia, serif",
                lineHeight: "1.8",
                padding: "20px"
            }
        });

        activeRendition.themes.register("sepia", {
            body: {
                background: "#f1e5cb",
                color: "#493b2b",
                fontFamily: "Georgia, serif",
                lineHeight: "1.8",
                padding: "20px"
            }
        });

        activeRendition.themes.register("dark", {
            body: {
                background: "#202623",
                color: "#e8e2d6",
                fontFamily: "Georgia, serif",
                lineHeight: "1.8",
                padding: "20px"
            }
        });

        activeRendition.themes.select("sepia");

        activeRendition.themes.fontSize(
            `${readerFontSize}%`
        );


        // Load the table of contents.
        const navigation =
            await activeEpub.loaded.navigation;

        const tocSelect =
            document.getElementById("reader-toc");

        tocSelect.innerHTML = "";

        function addTocItems(items, depth = 0) {

            items.forEach(item => {

                const option = document.createElement("option");

                option.value = item.href;

                option.textContent =
                    `${"— ".repeat(depth)}${item.label}`;

                tocSelect.appendChild(option);

                if (item.subitems?.length) {
                    addTocItems(item.subitems, depth + 1);
                }

            });

        }

        addTocItems(navigation.toc);


/* BUILD PRECISE TABLE OF CONTENTS POSITIONS */

const tocTargets = [];
const epubInstance = activeEpub;

async function collectTocTargets(items) {

    for (const item of items) {

        if (activeEpub !== epubInstance) return;

        const section = epubInstance.spine.get(item.href);

        if (section) {

            try {

                // Load the XHTML document containing this TOC target.
                await section.load(
                    epubInstance.load.bind(epubInstance)
                );

                // Separate the document path and fragment identifier.
                const fragment = item.href.includes("#")
                    ? decodeURIComponent(item.href.split("#").slice(1).join("#"))
                    : "";

                let targetElement = null;

                if (fragment) {

                    targetElement =
                        section.document.getElementById(fragment);

                    // Also support named anchors.
                    if (!targetElement) {
                        targetElement =
                            section.document.getElementsByName(fragment)[0];
                    }
                }

                // Use the target element, or the document body
                // when the TOC entry points to the start of a section.
                const element =
                    targetElement || section.document.body;

                const cfi = section.cfiFromElement(element);

                tocTargets.push({
                    href: item.href,
                    label: item.label,
                    cfi: cfi
                });

            } catch (error) {

                console.warn(
                    "Unable to resolve TOC position:",
                    item.href,
                    error
                );

            }
        }

        // Process nested TOC entries too.
        if (item.subitems?.length) {
            await collectTocTargets(item.subitems);
        }
    }
}

// Resolve chapter positions in the background so the book opens immediately.
collectTocTargets(navigation.toc)
    .catch(error => console.warn("TOC position scan stopped:", error));


        // Resume from the last saved position, if available.
const savedCfi = book.lastReadCfi || null;

await activeRendition.display(savedCfi || undefined);

lastSavedCfi = savedCfi;

        loading.hidden = true;

        document.getElementById("reader-status").textContent =
            "Ready to read";


        // Update page information.
        
activeRendition.on("relocated", location => {

    
    // Update page information.
    const displayed = location.start.displayed;

    if (displayed) {
        document.getElementById("reader-status").textContent =
            `Page ${displayed.page} of ${displayed.total}`;
    }

    // Save the current reading position.
const currentCfi = location.start.cfi;
pendingReadingCfi = currentCfi;

if (currentCfi && currentCfi !== lastSavedCfi) {

    clearTimeout(progressSaveTimeout);

    progressSaveTimeout = setTimeout(async () => {

        const currentBook = books.find(
            item => item.id === activeReaderBookId
        );

        if (!currentBook) return;

        currentBook.lastReadCfi = currentCfi;
        currentBook.lastReadAt = new Date().toISOString();

        try {
            await updateBook(currentBook);
            lastSavedCfi = currentCfi;
        } catch (error) {
            console.error("Unable to save reading progress:", error);
        }

    }, 700);
}

    // Identify the precise current reading position.


    if (!currentCfi || !tocTargets.length) return;

    let matchingTarget = null;

    // Find the nearest TOC target at or before the current position.
    for (const target of tocTargets) {

        const comparison = compareEpubCfi(
            target.cfi,
        currentCfi
        );

        if (comparison <= 0) {

            if (
                !matchingTarget ||
                compareEpubCfi(
                    target.cfi,
                    matchingTarget.cfi
                ) > 0
            ) {
                matchingTarget = target;
            }
        }
    }


    // Update the chapter dropdown and reader heading.
    if (matchingTarget) {

        const tocSelect =
            document.getElementById("reader-toc");

        const titleElement =
            document.getElementById("reader-title");

        tocSelect.value = matchingTarget.href;
        titleElement.textContent = matchingTarget.label;
    }
});



    } catch (error) {

        console.error("EPUB reader error:", error);

        loading.hidden = true;

        document.getElementById("reader-status").textContent =
            "Unable to open this book.";

        notify(
            "Unable to open this EPUB.\n\n" +
            error.message
        );

    }

}


/* CLOSE READER */

function closeEpubReader() {

    // Save any pending reading position before closing.
if (progressSaveTimeout) {

    clearTimeout(progressSaveTimeout);
    progressSaveTimeout = null;

    const currentBook = books.find(
        item => item.id === activeReaderBookId
    );

    if (currentBook && pendingReadingCfi) {

        currentBook.lastReadCfi = pendingReadingCfi;
        currentBook.lastReadAt = new Date().toISOString();

        updateBook(currentBook).catch(error => {
            console.error("Unable to save final reading position:", error);
        });

        lastSavedCfi = pendingReadingCfi;
    }
}

pendingReadingCfi = null;

    if (activeRendition) {
        activeRendition.destroy();
        activeRendition = null;
    }

    if (activeEpub) {
        activeEpub.destroy();
        activeEpub = null;
    }

    activeReaderBookId = null;

    document.getElementById("reader-overlay").hidden = true;

    document.getElementById("epub-viewer").innerHTML = "";

}


/* READ BOOK BUTTON */

document.getElementById("read-book-btn")
    .addEventListener("click", () => {

        if (selectedBookId !== null) {
            openEpubReader(selectedBookId);
        }

    });


/* CLOSE READER BUTTON */

document.getElementById("close-reader")
    .addEventListener("click", closeEpubReader);


/* PREVIOUS PAGE */

document.getElementById("reader-prev")
    .addEventListener("click", () => {

        if (activeRendition) {
            activeRendition.prev();
        }

    });


/* NEXT PAGE */

document.getElementById("reader-next")
    .addEventListener("click", () => {

        if (activeRendition) {
            activeRendition.next();
        }

    });


/* CHAPTER NAVIGATION */

document.getElementById("reader-toc")
    .addEventListener("change", event => {

        if (activeRendition && event.target.value) {
            activeRendition.display(event.target.value);
        }

    });


/* FONT SIZE */

document.getElementById("font-increase")
    .addEventListener("click", () => {

        readerFontSize = Math.min(
            readerFontSize + 10,
            180
        );

        if (activeRendition) {

            activeRendition.themes.fontSize(
                `${readerFontSize}%`
            );

        }

        document.getElementById("font-size-label").textContent =
            `${readerFontSize}%`;

    });


document.getElementById("font-decrease")
    .addEventListener("click", () => {

        readerFontSize = Math.max(
            readerFontSize - 10,
            70
        );

        if (activeRendition) {

            activeRendition.themes.fontSize(
                `${readerFontSize}%`
            );

        }

        document.getElementById("font-size-label").textContent =
            `${readerFontSize}%`;

    });


/* READING THEMES */

document.getElementById("reader-theme")
    .addEventListener("change", event => {

        if (activeRendition) {

            activeRendition.themes.select(
                event.target.value
            );

        }

    });

/* =====================================
   IMMERSIVE READER KEYBOARD CONTROLS
===================================== */

function handleReaderKeyboard(event) {

    if (!activeRendition) return;

    if (event.key === "ArrowLeft") {
        event.preventDefault();
        activeRendition.prev();
    }

    else if (event.key === "ArrowRight") {
        event.preventDefault();
        activeRendition.next();
    }

    else if (event.key === "Escape") {
        event.preventDefault();
        closeEpubReader();
    }
}

// Keyboard input outside the EPUB iframe.
document.addEventListener("keydown", event => {

    const readerOverlay = document.getElementById("reader-overlay");

    if (readerOverlay.hidden) return;

    handleReaderKeyboard(event);
});



/* =====================================
   EPUB TAP ZONES AND SWIPE
===================================== */

let epubTouchStart = null;
let epubLastSwipeAt = 0;

function toggleReaderControls() {
    if (readerScreen.classList.contains("controls-visible")) {
        clearTimeout(toolbarTimeout);
        readerScreen.classList.remove("controls-visible");
    } else {
        showReaderControls();
        clearTimeout(toolbarTimeout);   // stay visible until tapped away
    }
}

function handleEpubTap(event) {
    if (!activeRendition) return;
    if (Date.now() - epubLastSwipeAt < 400) return;
    if (event.target && event.target.closest && event.target.closest("a")) return;

    const view = event.view || event.target?.ownerDocument?.defaultView;
    const selection = view?.getSelection?.();
    if (selection && !selection.isCollapsed) return;

    // The chapter iframe is as wide as all its pages, so subtract the scroll offset.
    const container = document.querySelector("#epub-viewer .epub-container");
    const width = container ? container.clientWidth : window.innerWidth;
    const x = event.clientX - (container ? container.scrollLeft : 0);

    if (x < width * 0.25) activeRendition.prev();
    else if (x > width * 0.75) activeRendition.next();
    else toggleReaderControls();
}

function handleEpubTouchStart(event) {
    const touch = event.changedTouches && event.changedTouches[0];
    epubTouchStart = touch && event.touches.length === 1
        ? { x: touch.screenX, y: touch.screenY }
        : null;
}

function handleEpubTouchEnd(event) {
    if (!epubTouchStart || !activeRendition) return;
    const touch = event.changedTouches[0];
    const dx = touch.screenX - epubTouchStart.x;
    const dy = touch.screenY - epubTouchStart.y;
    epubTouchStart = null;

    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 2) {
        epubLastSwipeAt = Date.now();
        if (dx < 0) activeRendition.next();
        else activeRendition.prev();
    }
}


/* =====================================
   TOAST MESSAGES
===================================== */

function notify(message) {
    let container = document.getElementById("toast-container");

    if (!container) {
        container = document.createElement("div");
        container.id = "toast-container";
        container.className = "toast-container";
        document.body.appendChild(container);
    }

    const toast = document.createElement("div");
    toast.className = "toast";
    if (/unable|failed|error/i.test(message)) toast.classList.add("error");
    toast.textContent = message;
    container.appendChild(toast);

    setTimeout(() => toast.remove(), 4200);
}


/* =====================================
   SETTINGS, STORAGE PROTECTION, INSTALL
===================================== */

function formatBytes(bytes) {
    if (bytes < 1024 * 1024 * 1024) return formatFileSize(bytes);
    return (bytes / (1024 ** 3)).toFixed(2) + " GB";
}

async function requestPersistence() {
    try {
        return navigator.storage && navigator.storage.persist
            ? await navigator.storage.persist()
            : false;
    } catch {
        return false;
    }
}

async function refreshSettings() {
    const totalBytes = books.reduce((sum, book) => sum + (book.fileSize || 0), 0);

    let text = `${books.length} books · ${formatBytes(totalBytes)} of book files`;

    if (navigator.storage && navigator.storage.estimate) {
        const { usage, quota } = await navigator.storage.estimate();
        text += `\nBrowser storage used: ${formatBytes(usage || 0)} of ${formatBytes(quota || 0)} available`;
    }

    document.getElementById("settings-storage").textContent = text;

    const status = document.getElementById("settings-persist-status");
    const button = document.getElementById("persist-btn");

    if (navigator.storage && navigator.storage.persisted) {
        const persisted = await navigator.storage.persisted();
        status.textContent = persisted
            ? "✓ Protected: your browser won't clear this library automatically."
            : "Not yet protected: the browser may clear your library if the device runs low on space.";
        button.hidden = persisted;
    } else {
        status.textContent = "This browser doesn't support storage protection. Keep regular backups.";
        button.hidden = true;
    }
}

document.getElementById("persist-btn").addEventListener("click", async () => {
    const granted = await requestPersistence();
    notify(granted
        ? "Library protected from automatic cleanup."
        : "Your browser didn't grant protection. Installing the app to your home screen usually helps.");
    refreshSettings();
});

document.getElementById("settings-backup-btn")
    .addEventListener("click", () => document.getElementById("backup-btn").click());

document.getElementById("settings-restore-btn")
    .addEventListener("click", () => document.getElementById("restore-btn").click());

let deferredInstallPrompt = null;

window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    deferredInstallPrompt = event;
    document.getElementById("install-app-btn").hidden = false;
});

window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    document.getElementById("install-app-btn").hidden = true;
});

document.getElementById("install-app-btn").addEventListener("click", async () => {
    if (!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
    document.getElementById("install-app-btn").hidden = true;
});

if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(error => {
        console.warn("Service worker registration failed:", error);
    });
}


startApplication();
