use serde_json::{json, Value};
use std::ffi::CStr;
use std::mem::{size_of, MaybeUninit};
use std::process::Command;
use std::sync::OnceLock;
use std::time::Duration;

fn sysctl(name: &CStr, buffer: *mut libc::c_void, length: &mut usize) -> bool {
    // Each caller supplies writable storage of the specified length.
    unsafe { libc::sysctlbyname(name.as_ptr(), buffer, length, std::ptr::null_mut(), 0) == 0 }
}

fn sysctl_value<T: Copy>(name: &CStr) -> Option<T> {
    // Only numeric types and C structs containing numeric fields are read here.
    let mut value = MaybeUninit::<T>::zeroed();
    let mut length = size_of::<T>();
    if sysctl(name, value.as_mut_ptr().cast(), &mut length) && length == size_of::<T>() {
        return Some(unsafe { value.assume_init() });
    }
    None
}

fn sysctl_text(name: &CStr) -> Option<String> {
    let mut bytes = [0u8; 256];
    let mut length = bytes.len();
    if !sysctl(name, bytes.as_mut_ptr().cast(), &mut length) {
        return None;
    }
    let text = CStr::from_bytes_until_nul(bytes.get(..length)?)
        .ok()?
        .to_str()
        .ok()?
        .trim();
    (!text.is_empty()).then(|| text.to_owned())
}

fn sysctl_size(name: &CStr) -> Option<u64> {
    sysctl_value::<u64>(name).or_else(|| sysctl_value::<u32>(name).map(u64::from))
}

fn architecture() -> &'static str {
    if cfg!(target_arch = "aarch64") || sysctl_value::<i32>(c"sysctl.proc_translated") == Some(1) {
        "arm64"
    } else {
        "x86_64"
    }
}

fn hypervisor_available() -> Option<bool> {
    match sysctl_value::<i32>(c"kern.hv_support") {
        Some(1) => Some(true),
        Some(0) => Some(false),
        _ => None,
    }
}

// libc deprecates this binding in favor of an additional crate. The public
// macOS function remains the entry point for the host statistics calls below.
#[allow(deprecated)]
fn host_port() -> libc::mach_port_t {
    // Hold a single reference for the life of the process instead of
    // acquiring a new Mach send right on every refresh.
    static HOST_PORT: OnceLock<libc::mach_port_t> = OnceLock::new();
    *HOST_PORT.get_or_init(|| unsafe { libc::mach_host_self() })
}

fn cpu_ticks() -> Option<[u32; libc::CPU_STATE_MAX as usize]> {
    let mut info = MaybeUninit::<libc::host_cpu_load_info>::zeroed();
    let mut count = libc::HOST_CPU_LOAD_INFO_COUNT;
    let result = unsafe {
        libc::host_statistics(
            host_port(),
            libc::HOST_CPU_LOAD_INFO,
            info.as_mut_ptr().cast(),
            &mut count,
        )
    };
    if result != libc::KERN_SUCCESS || count < libc::HOST_CPU_LOAD_INFO_COUNT {
        return None;
    }
    Some(unsafe { info.assume_init() }.cpu_ticks)
}

fn cpu_usage() -> Option<f64> {
    let first = cpu_ticks()?;
    std::thread::sleep(Duration::from_millis(250));
    let last = cpu_ticks()?;
    let elapsed = last
        .into_iter()
        .zip(first)
        .map(|(last, first)| u64::from(last.wrapping_sub(first)))
        .sum::<u64>();
    let idle_index = libc::CPU_STATE_IDLE as usize;
    let idle = u64::from(last[idle_index].wrapping_sub(first[idle_index]));
    (elapsed > 0).then(|| (elapsed - idle) as f64 * 100.0 / elapsed as f64)
}

struct MemoryUsage {
    used_bytes: u64,
    compressed_bytes: u64,
}

fn memory_usage() -> Option<MemoryUsage> {
    let mut stats = MaybeUninit::<libc::vm_statistics64>::zeroed();
    let mut count = libc::HOST_VM_INFO64_COUNT;
    let result = unsafe {
        libc::host_statistics64(
            host_port(),
            libc::HOST_VM_INFO64,
            stats.as_mut_ptr().cast(),
            &mut count,
        )
    };
    if result != libc::KERN_SUCCESS || count < libc::HOST_VM_INFO64_COUNT {
        return None;
    }
    let page_size = u64::try_from(unsafe { libc::sysconf(libc::_SC_PAGESIZE) }).ok()?;
    if page_size == 0 {
        return None;
    }
    let stats = unsafe { stats.assume_init() };
    let compressed_pages = u64::from(stats.compressor_page_count);
    // Estimate resident use from wired, non-reclaimable internal and
    // compressor pages, excluding file cache and purgeable memory.
    let resident_pages = u64::from(stats.wire_count)
        + u64::from(
            stats
                .internal_page_count
                .saturating_sub(stats.purgeable_count),
        )
        + compressed_pages;
    Some(MemoryUsage {
        used_bytes: resident_pages * page_size,
        compressed_bytes: compressed_pages * page_size,
    })
}

fn command_output(program: &str, args: &[&str]) -> Option<Vec<u8>> {
    let output = Command::new(program).args(args).output().ok()?;
    output.status.success().then_some(output.stdout)
}

fn system_profiler(data_type: &str) -> Option<Value> {
    let output = command_output(
        "/usr/sbin/system_profiler",
        &["-json", "-timeout", "5", data_type],
    )?;
    let mut report = serde_json::from_slice::<Value>(&output).ok()?;
    report.as_object_mut()?.remove(data_type)
}

fn report_string<'a>(item: &'a Value, fields: &[&str]) -> Option<&'a str> {
    fields.iter().find_map(|field| {
        item.get(field)
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|value| !value.is_empty())
    })
}

fn graphics_name(gpu: &Value) -> Option<&str> {
    report_string(gpu, &["sppci_model", "_name"])
}

fn graphics() -> Vec<Value> {
    let Some(report) = system_profiler("SPDisplaysDataType") else {
        return Vec::new();
    };
    report
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|gpu| graphics_name(gpu).map(|name| json!({ "name": name })))
        .collect()
}

fn graphics_vendor(gpu: &Value) -> Option<&'static str> {
    let vendor =
        report_string(gpu, &["spdisplays_vendor", "spdisplays_vendor-id"])?.to_ascii_lowercase();
    if vendor.contains("apple") || vendor.contains("0x106b") {
        Some("Apple")
    } else if vendor.contains("intel") || vendor.contains("0x8086") {
        Some("Intel")
    } else if vendor.contains("amd")
        || vendor.contains("ati")
        || vendor.contains("0x1002")
        || vendor.contains("radeon")
    {
        Some("AMD")
    } else if vendor.contains("nvidia") || vendor.contains("0x10de") {
        Some("NVIDIA")
    } else {
        None
    }
}

fn display_connection(display: &Value) -> Option<&'static str> {
    let connection = report_string(display, &["spdisplays_connection_type"])?;
    match connection
        .trim_start_matches("spdisplays_")
        .to_ascii_lowercase()
        .as_str()
    {
        "internal" => Some("internal"),
        "displayport" => Some("displayport"),
        "hdmi" => Some("hdmi"),
        "vga" => Some("vga"),
        "dvi" => Some("dvi"),
        "thunderbolt" => Some("thunderbolt"),
        "usb-c" | "usb_c" => Some("usb-c"),
        _ => None,
    }
}

fn metal_support(gpu: &Value) -> Option<String> {
    let raw = report_string(gpu, &["spdisplays_metal", "spdisplays_metal_support"])?;
    match raw {
        "spdisplays_metal4" | "spdisplays_metal_4" => Some("Metal 4".to_owned()),
        "spdisplays_metal3" | "spdisplays_metal_3" => Some("Metal 3".to_owned()),
        "spdisplays_metal2" | "spdisplays_metal_2" => Some("Metal 2".to_owned()),
        _ if !raw.starts_with("spdisplays_") => Some(raw.to_owned()),
        _ => None,
    }
}

pub(crate) fn collect_gpu_display_info() -> Result<Value, String> {
    let profile = system_profiler("SPDisplaysDataType")
        .ok_or("macOS System Information could not read graphics and display data")?;
    parse_gpu_display_info(&profile, architecture() == "arm64")
}

fn parse_gpu_display_info(profile: &Value, arm64: bool) -> Result<Value, String> {
    let entries = profile
        .as_array()
        .ok_or("macOS graphics report returned an invalid payload")?;
    let gpus = entries
        .iter()
        .filter_map(|gpu| {
            let name = graphics_name(gpu)?;
            let vendor = graphics_vendor(gpu);
            let unified = arm64 && vendor == Some("Apple");
            Some(json!({
                "name": name,
                "vendor": vendor,
                "metal": metal_support(gpu),
                "cores": report_string(gpu, &["spdisplays_cores"]).and_then(|cores| cores.parse::<u32>().ok())
                    .or_else(|| gpu.get("spdisplays_cores").and_then(Value::as_u64).and_then(|cores| u32::try_from(cores).ok())),
                "video_memory": report_string(gpu, &["spdisplays_vram"]),
                "shared_memory": report_string(gpu, &["spdisplays_vram_shared"]),
                "unified_memory": unified,
                "has_main_display": display_entries(gpu).any(is_main_display),
            }))
        })
        .collect::<Vec<_>>();
    let monitors = entries
        .iter()
        .flat_map(display_entries)
        .filter(|display| report_string(display, &["spdisplays_online"]) != Some("spdisplays_no"))
        .map(|display| {
            // Model and display settings only. The full report can contain
            // serial numbers and hardware IDs.
            json!({
                "model": report_string(display, &["_name"]),
                "connection": display_connection(display),
                "pixel_resolution": report_string(display, &["_spdisplays_pixels", "spdisplays_pixelresolution"]),
                "current_mode": report_string(display, &["_spdisplays_resolution", "spdisplays_resolution"]),
                "main": is_main_display(display),
            })
        })
        .collect::<Vec<_>>();
    Ok(json!({ "platform": "macos", "gpus": gpus, "monitors": monitors }))
}

fn display_entries(gpu: &Value) -> impl Iterator<Item = &Value> {
    gpu.get("spdisplays_ndrvs")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
}

fn is_main_display(display: &Value) -> bool {
    report_string(display, &["spdisplays_main"]) == Some("spdisplays_yes")
}

#[cfg(test)]
mod gpu_display_tests {
    use super::parse_gpu_display_info;
    use serde_json::{json, Value};

    fn sample_report() -> Value {
        json!([
            {
                "sppci_model": "Apple M3",
                "spdisplays_vendor": "Apple",
                "spdisplays_metal": "spdisplays_metal3",
                "spdisplays_cores": "10",
                "spdisplays_vram_shared": "10 GB",
                "spdisplays_ndrvs": [
                    {
                        "_name": "Built-in Retina Display",
                        "spdisplays_connection_type": "spdisplays_internal",
                        "_spdisplays_pixels": "3024 x 1964",
                        "_spdisplays_resolution": "3024 x 1964 Retina",
                        "spdisplays_main": "spdisplays_yes",
                        "spdisplays_online": "spdisplays_yes",
                        "serial_num": "must not be exported"
                    },
                    {
                        "_name": "Offline display",
                        "spdisplays_online": "spdisplays_no",
                        "spdisplays_main": "spdisplays_no"
                    }
                ]
            },
            {
                "sppci_model": "Intel Iris Plus Graphics",
                "spdisplays_vendor": "Intel",
                "spdisplays_metal": "spdisplays_metal2",
                "spdisplays_cores": 4,
                "spdisplays_vram": "1536 MB",
                "spdisplays_ndrvs": [
                    {
                        "_name": "External Display",
                        "spdisplays_connection_type": "spdisplays_displayport",
                        "_spdisplays_pixels": "1920 x 1080",
                        "spdisplays_main": "spdisplays_no"
                    }
                ]
            },
            {
                "sppci_model": "Mystery Graphics",
                "spdisplays_vendor": "unrecognized-vendor",
                "spdisplays_metal": "spdisplays_unknown_future_value",
                "spdisplays_cores": "unknown",
                "spdisplays_ndrvs": []
            },
            {
                "sppci_model": "AMD Radeon Example",
                "spdisplays_metal": "spdisplays_metal_unknown",
                "spdisplays_ndrvs": []
            }
        ])
    }

    #[test]
    fn parses_multiple_gpus_displays_and_optional_fields() {
        let result = parse_gpu_display_info(&sample_report(), true).unwrap();
        assert_eq!(result["platform"], "macos");
        assert_eq!(result["gpus"].as_array().unwrap().len(), 4);
        assert_eq!(result["monitors"].as_array().unwrap().len(), 2);
        assert_eq!(result["gpus"][0]["vendor"], "Apple");
        assert_eq!(result["gpus"][0]["unified_memory"], true);
        assert_eq!(result["gpus"][0]["metal"], "Metal 3");
        assert_eq!(result["gpus"][0]["cores"], 10);
        assert_eq!(result["gpus"][0]["has_main_display"], true);
        assert_eq!(result["gpus"][1]["vendor"], "Intel");
        assert_eq!(result["gpus"][1]["unified_memory"], false);
        assert_eq!(result["gpus"][1]["cores"], 4);
        assert_eq!(result["gpus"][2]["vendor"], Value::Null);
        assert_eq!(result["gpus"][2]["metal"], Value::Null);
        assert_eq!(result["gpus"][2]["cores"], Value::Null);
        assert_eq!(result["gpus"][2]["has_main_display"], false);
        assert_eq!(result["gpus"][3]["vendor"], Value::Null);
        assert_eq!(result["gpus"][3]["metal"], Value::Null);
        assert_eq!(result["monitors"][0]["connection"], "internal");
        assert_eq!(result["monitors"][0]["main"], true);
        assert_eq!(result["monitors"][1]["connection"], "displayport");
        assert_eq!(result["monitors"][1]["main"], false);
        assert!(result.to_string().find("must not be exported").is_none());
    }

    #[test]
    fn intel_architecture_does_not_mark_apple_gpu_as_unified() {
        let result = parse_gpu_display_info(&sample_report(), false).unwrap();
        assert_eq!(result["gpus"][0]["unified_memory"], false);
    }

    #[test]
    fn rejects_non_array_system_profiler_payload() {
        assert!(parse_gpu_display_info(&json!({"unexpected": true}), false).is_err());
    }
}

pub(crate) fn collect_mainboard_firmware_info() -> Result<Value, String> {
    let hardware = system_profiler("SPHardwareDataType")
        .and_then(|report| report.as_array()?.first().cloned());
    let firmware = hardware
        .as_ref()
        .and_then(|item| report_string(item, &["system_firmware_version", "boot_rom_version"]));
    let bootloader = hardware
        .as_ref()
        .and_then(|item| report_string(item, &["os_loader_version"]));
    let pci_devices = system_profiler("SPPCIDataType").and_then(|report| {
        Some(
            report
                .as_array()?
                .iter()
                .take(40)
                .filter_map(|item| {
                    let name = report_string(item, &["sppci_model", "_name"])?;
                    let driver_installed = match report_string(item, &["sppci_driver_installed"]) {
                        Some("Yes" | "sppci_yes") => Some(true),
                        Some("No" | "sppci_no") => Some(false),
                        _ => None,
                    };
                    Some(json!({
                        "name": name,
                        "vendor_id": report_string(item, &["sppci_vendor-id"]),
                        "driver_installed": driver_installed,
                    }))
                })
                .collect::<Vec<_>>(),
        )
    });
    let model = sysctl_text(c"hw.model");
    Ok(json!({
        "platform": "macos",
        "board": {
            "manufacturer": "Apple",
            "product": model,
            "model_name": hardware.as_ref().and_then(|item| report_string(item, &["machine_name"])),
            "architecture": architecture(),
        },
        "firmware": {
            "system_firmware_version": firmware,
            "os_loader_version": bootloader,
        },
        "security": {
            "hypervisor_available": hypervisor_available(),
            "sip_status": system_integrity_protection(),
        },
        "pci_devices": pci_devices,
    }))
}

fn system_integrity_protection() -> Option<&'static str> {
    let output = command_output("/usr/bin/csrutil", &["status"])?;
    let status = std::str::from_utf8(&output)
        .ok()?
        .lines()
        .next()?
        .strip_prefix("System Integrity Protection status: ")?;
    if status.contains("Custom Configuration") {
        Some("custom")
    } else if status == "enabled." {
        Some("enabled")
    } else if status == "disabled." {
        Some("disabled")
    } else {
        None
    }
}

fn memory_modules() -> Option<Value> {
    let report = system_profiler("SPMemoryDataType")?;
    let slots = report
        .as_array()?
        .iter()
        .filter_map(|group| group.get("_items").and_then(Value::as_array))
        .flatten()
        .filter_map(|slot| {
            let capacity = slot.get("dimm_size")?.as_str()?;
            if capacity.is_empty() || capacity.eq_ignore_ascii_case("empty") {
                return None;
            }
            // Retain display fields only. The source also reports
            // identifiers such as the DIMM serial number.
            Some(json!({
                "slot": slot.get("_name").and_then(Value::as_str),
                "manufacturer": slot.get("dimm_manufacturer").and_then(Value::as_str),
                "part_number": slot.get("dimm_part_number").and_then(Value::as_str),
                "capacity": capacity,
                "memory_type": slot.get("dimm_type").and_then(Value::as_str),
                "reported_speed": slot.get("dimm_speed").and_then(Value::as_str),
            }))
        })
        .collect::<Vec<_>>();
    Some(json!(slots))
}

fn filesystem_stats(path: &CStr) -> Option<libc::statfs> {
    let mut info = MaybeUninit::<libc::statfs>::zeroed();
    if unsafe { libc::statfs(path.as_ptr(), info.as_mut_ptr()) } != 0 {
        return None;
    }
    Some(unsafe { info.assume_init() })
}

fn startup_volume() -> Option<Value> {
    let info = filesystem_stats(c"/System/Volumes/Data").or_else(|| filesystem_stats(c"/"))?;
    let block_size = u64::from(info.f_bsize);
    Some(json!({
        "size_bytes": info.f_blocks.checked_mul(block_size)?,
        "free_bytes": info.f_bavail.checked_mul(block_size)?,
    }))
}

fn battery_detected() -> Option<bool> {
    let output = command_output("/usr/bin/pmset", &["-g", "batt"])?;
    let output = std::str::from_utf8(&output).ok()?;
    Some(output.contains("InternalBattery"))
}

pub(crate) fn collect_hardware_overview() -> Result<Value, String> {
    let model = sysctl_text(c"hw.model");
    let version = sysctl_text(c"kern.osproductversion");
    let boot_at = sysctl_value::<libc::timeval>(c"kern.boottime")
        .and_then(|boot| boot.tv_sec.checked_mul(1000));
    let total = sysctl_value::<u64>(c"hw.memsize");
    let used = memory_usage().map(|usage| usage.used_bytes);
    let available = total
        .zip(used)
        .map(|(total, used)| total.saturating_sub(used));
    Ok(json!({
        "platform": "macos",
        "device": {
            "manufacturer": "Apple",
            "model": model,
        },
        "system": {
            "caption": "macOS",
            "version": version,
            "build": sysctl_text(c"kern.osversion"),
            "architecture": architecture(),
            "boot_at": boot_at,
        },
        "core": {
            "cpu_name": sysctl_text(c"machdep.cpu.brand_string"),
            "cpu_cores": sysctl_value::<u32>(c"hw.physicalcpu"),
            "cpu_threads": sysctl_value::<u32>(c"hw.logicalcpu"),
            "memory_total_bytes": total,
            "memory_available_bytes": available,
            "gpus": graphics(),
            "startup_volume": startup_volume(),
        },
        "firmware": { "hypervisor_available": hypervisor_available() },
        "battery": { "status": battery_detected().map(|detected| if detected { "present" } else { "not_detected" }) },
    }))
}

pub(crate) fn collect_cpu_memory_info() -> Result<Value, String> {
    let architecture = architecture();
    let total = sysctl_value::<u64>(c"hw.memsize");
    Ok(json!({
        "platform": "macos",
        "cpu": {
            "name": sysctl_text(c"machdep.cpu.brand_string"),
            "manufacturer": if architecture == "arm64" { Some("Apple".to_owned()) } else { sysctl_text(c"machdep.cpu.vendor") },
            "architecture": architecture,
            "cores": sysctl_value::<u32>(c"hw.physicalcpu"),
            "threads": sysctl_value::<u32>(c"hw.logicalcpu"),
            "max_clock_mhz": sysctl_size(c"hw.cpufrequency_max").map(|hz| hz / 1_000_000),
            "l2_cache_kb": sysctl_size(c"hw.l2cachesize").map(|bytes| bytes / 1024),
            "l3_cache_kb": sysctl_size(c"hw.l3cachesize").map(|bytes| bytes / 1024),
            "hypervisor_available": hypervisor_available(),
        },
        "memory": {
            "total_bytes": total,
            "unified": architecture == "arm64",
            "modules": if architecture == "x86_64" { memory_modules() } else { None },
        },
        "current": current_stats(total),
    }))
}

pub(crate) fn collect_cpu_memory_live_stats() -> Result<Value, String> {
    Ok(current_stats(sysctl_value::<u64>(c"hw.memsize")))
}

fn current_stats(total: Option<u64>) -> Value {
    let cpu_usage = cpu_usage();
    let memory = memory_usage();
    let used = memory
        .as_ref()
        .map(|usage| total.map_or(usage.used_bytes, |total| total.min(usage.used_bytes)));
    let available = total.zip(used).map(|(total, used)| total - used);
    json!({
        "cpu_usage_percent": cpu_usage,
        "memory_used_bytes": used,
        "memory_available_bytes": available,
        "memory_compressed_bytes": memory.map(|usage| usage.compressed_bytes),
        "swap_used_bytes": sysctl_value::<libc::xsw_usage>(c"vm.swapusage").map(|swap| swap.xsu_used),
    })
}
