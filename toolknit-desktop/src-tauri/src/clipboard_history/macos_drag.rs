use objc2::{
    define_class, msg_send,
    rc::{autoreleasepool, Retained},
    runtime::ProtocolObject,
    AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly,
};
use objc2_app_kit::{
    NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession, NSDraggingSource,
    NSEvent, NSEventType, NSImage, NSImageNameMultipleDocuments, NSPasteboardItem,
    NSPasteboardTypeFileURL, NSPasteboardTypeString, NSWindow, NSWorkspace,
};
use objc2_foundation::{NSArray, NSObject, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString};
use std::{cell::RefCell, path::PathBuf};
use tokio::sync::oneshot;

const FAILURE: &str = "clipboard:drag-failed";
type Completion = oneshot::Sender<Result<bool, String>>;

thread_local! {
    static SOURCE: RefCell<Option<Retained<DragSource>>> = const { RefCell::new(None) };
}

pub enum Payload {
    Text(String),
    Image(PathBuf),
}

define_class!(
    #[unsafe(super(NSObject))]
    #[name = "ToolKnitClipboardDragSource"]
    #[thread_kind = MainThreadOnly]
    #[ivars = RefCell<Option<Completion>>]
    struct DragSource;

    unsafe impl NSObjectProtocol for DragSource {}

    unsafe impl NSDraggingSource for DragSource {
        #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
        fn source_operation(&self, _session: &NSDraggingSession, _context: NSDraggingContext) -> NSDragOperation {
            NSDragOperation::Copy
        }

        #[unsafe(method(draggingSession:endedAtPoint:operation:))]
        fn finished(&self, _session: &NSDraggingSession, _point: NSPoint, operation: NSDragOperation) {
            let keepalive = SOURCE.with(|slot| slot.borrow_mut().take());
            if let Some(completion) = self.ivars().borrow_mut().take() {
                let _ = completion.send(Ok(operation.contains(NSDragOperation::Copy)));
            }
            drop(keepalive);
        }
    }
);

impl DragSource {
    fn new(marker: MainThreadMarker, completion: Completion) -> Retained<Self> {
        let this = Self::alloc(marker).set_ivars(RefCell::new(Some(completion)));
        // SAFETY: DragSource is an NSObject subclass and all Rust fields are initialized.
        unsafe { msg_send![super(this), init] }
    }
}

pub async fn start(window: tauri::WebviewWindow, payload: Payload) -> Result<bool, String> {
    let (sender, receiver) = oneshot::channel();
    let owner = window.clone();
    window
        .run_on_main_thread(move || {
            let mut completion = Some(sender);
            let result = autoreleasepool(|_| begin(&owner, payload, &mut completion));
            if let Some(sender) = completion {
                let _ = sender.send(result.map(|()| false).map_err(str::to_string));
            }
        })
        .map_err(|_| FAILURE)?;
    receiver.await.map_err(|_| FAILURE)?
}

fn begin(
    window: &tauri::WebviewWindow,
    payload: Payload,
    completion: &mut Option<Completion>,
) -> Result<(), &'static str> {
    let marker = MainThreadMarker::new().ok_or(FAILURE)?;
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return Ok(());
    }
    let pointer = window.ns_window().map_err(|_| FAILURE)?.cast::<NSWindow>();
    // SAFETY: This closure runs on the main thread and retains the owning Tauri window.
    let window = unsafe { pointer.as_ref() }.ok_or(FAILURE)?;
    let event = window.currentEvent().filter(|event| {
        event.windowNumber() == window.windowNumber()
            && matches!(
                event.r#type(),
                NSEventType::LeftMouseDown | NSEventType::LeftMouseDragged
            )
    });
    let Some(event) = event.filter(|_| window.isVisible()) else {
        return Ok(());
    };
    let view = window.contentView().ok_or(FAILURE)?;
    let item = NSPasteboardItem::new();
    let icon = match payload {
        Payload::Text(text) => {
            // SAFETY: The AppKit pasteboard type and image name are immutable NSString constants.
            if !item.setString_forType(&NSString::from_str(&text), unsafe {
                NSPasteboardTypeString
            }) {
                return Err(FAILURE);
            }
            NSImage::imageNamed(unsafe { NSImageNameMultipleDocuments }).ok_or(FAILURE)?
        }
        Payload::Image(path) => {
            let url = url::Url::from_file_path(&path).map_err(|_| FAILURE)?;
            let name = path.to_str().ok_or(FAILURE)?;
            // SAFETY: The AppKit pasteboard type is an immutable NSString constant.
            if !item.setString_forType(&NSString::from_str(url.as_str()), unsafe {
                NSPasteboardTypeFileURL
            }) {
                return Err(FAILURE);
            }
            NSWorkspace::sharedWorkspace().iconForFile(&NSString::from_str(name))
        }
    };
    let dragging = NSDraggingItem::initWithPasteboardWriter(
        NSDraggingItem::alloc(),
        ProtocolObject::from_ref(&*item),
    );
    let point = view.convertPoint_fromView(window.mouseLocationOutsideOfEventStream(), None);
    let frame = NSRect::new(
        NSPoint::new(point.x - 16.0, point.y - 16.0),
        NSSize::new(32.0, 32.0),
    );
    // SAFETY: NSImage is a valid contents object for NSDraggingItem.
    unsafe { dragging.setDraggingFrame_contents(frame, Some(&icon)) };
    if NSEvent::pressedMouseButtons() & 1 == 0 {
        return Ok(());
    }
    let source = DragSource::new(marker, completion.take().ok_or(FAILURE)?);
    SOURCE.with(|slot| slot.replace(Some(source.clone())));
    view.beginDraggingSessionWithItems_event_source(
        &NSArray::from_slice(&[&*dragging]),
        &event,
        ProtocolObject::from_ref(&*source),
    );
    Ok(())
}
