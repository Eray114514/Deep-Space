// This file is part of the FidelityFX SDK.
//
// Copyright (C) 2026 Advanced Micro Devices, Inc.
// 
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files(the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and /or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions :
//
// The above copyright notice and this permission notice shall be included in
// all copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
// THE SOFTWARE.

// Port of ffx_fsr3upscaler_rcas_pass.hlsl (60f4ea8), Slang WGSL backend.
// See tools/fsr/port-shaders.py for the annotated WebGPU adaptations.
struct SLANG_ParameterGroup_cbRCAS_std140_0
{
    @align(16) rcasConfig_0 : vec4<u32>,
};

@group(0) @binding(0) var<uniform> cbRCAS_0 : SLANG_ParameterGroup_cbRCAS_std140_0;
@group(0) @binding(1) var r_rcas_input_0 : texture_2d<f32>;

@group(0) @binding(2) var r_input_exposure_0 : texture_2d<f32>;

@group(0) @binding(3) var rw_upscaled_output_0 : texture_storage_2d<rgba16float, write>;

fn rcp_0( x_0 : f32) -> f32
{
    return 1.0f / x_0;
}

fn ffxBitfieldExtract_0( src_0 : u32,  off_0 : u32,  bits_0 : u32) -> u32
{
    return (((src_0 >> (off_0))) & ((((u32(1) << (bits_0))) - u32(1))));
}

fn ffxBitfieldInsertMask_0( src_1 : u32,  ins_0 : u32,  bits_1 : u32) -> u32
{
    var mask_0 : u32 = ((u32(1) << (bits_1))) - u32(1);
    return (((ins_0 & (mask_0))) | (((src_1 & ((~mask_0))))));
}

fn ffxRemapForQuad_0( a_0 : u32) -> vec2<u32>
{
    return vec2<u32>(ffxBitfieldExtract_0(a_0, u32(1), u32(3)), ffxBitfieldInsertMask_0(ffxBitfieldExtract_0(a_0, u32(3), u32(3)), a_0, u32(1)));
}

fn RCASConfig_0() -> vec4<u32>
{
    return cbRCAS_0.rcasConfig_0;
}

fn LoadRCAS_Input_0( iPxPos_0 : vec2<i32>) -> vec4<f32>
{
    var _S1 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(iPxPos_0), u32(0)));
    return (textureLoad((r_rcas_input_0), ((_S1)).xy, ((_S1)).z));
}

fn Exposure_0() -> f32
{
    const _S2 : vec3<i32> = vec3<i32>(vec3<u32>(vec2<u32>(u32(0), u32(0)), u32(0)));
    var exposure_0 : f32 = (textureLoad((r_input_exposure_0), ((_S2)).xy, ((_S2)).z).xy).x;
    var exposure_1 : f32;
    if(exposure_0 == 0.0f)
    {
        exposure_1 = 1.0f;
    }
    else
    {
        exposure_1 = exposure_0;
    }
    return exposure_1;
}

fn FsrRcasLoadF_0( p_0 : vec2<i32>) -> vec4<f32>
{
    var _S3 : vec4<f32> = LoadRCAS_Input_0(p_0);
    var fColor_0 : vec4<f32> = _S3;
    var _S4 : vec3<f32> = _S3.xyz * vec3<f32>(Exposure_0());
    fColor_0.x = _S4.x;
    fColor_0.y = _S4.y;
    fColor_0.z = _S4.z;
    return fColor_0;
}

fn FsrRcasInputF_0( r_0 : ptr<function, f32>,  g_0 : ptr<function, f32>,  b_0 : ptr<function, f32>)
{
    return;
}

fn ffxMax3_0( x_1 : f32,  y_0 : f32,  z_0 : f32) -> f32
{
    return max(x_1, max(y_0, z_0));
}

fn ffxMin3_0( x_2 : f32,  y_1 : f32,  z_1 : f32) -> f32
{
    return min(x_2, min(y_1, z_1));
}

fn ffxAsUInt32_0( x_3 : f32) -> u32
{
    return (bitcast<u32>((x_3)));
}

fn ffxAsFloat_0( x_4 : u32) -> f32
{
    return (bitcast<f32>((x_4)));
}

fn ffxApproximateReciprocalMedium_0( value_0 : f32) -> f32
{
    var b_1 : f32 = ffxAsFloat_0(u32(2129764351) - ffxAsUInt32_0(value_0));
    return b_1 * (- b_1 * value_0 + 2.0f);
}

fn ffxSaturate_0( x_5 : f32) -> f32
{
    return saturate(x_5);
}

fn ffxMin_0( x_6 : f32,  y_2 : f32) -> f32
{
    return min(x_6, y_2);
}

fn ffxReciprocal_0( x_7 : f32) -> f32
{
    return rcp_0(x_7);
}

fn FsrRcasF_0( pixR_0 : ptr<function, f32>,  pixG_0 : ptr<function, f32>,  pixB_0 : ptr<function, f32>,  ip_0 : vec2<u32>,  con_0 : vec4<u32>)
{
    var _S5 : vec2<i32> = vec2<i32>(ip_0);
    var b_2 : vec3<f32> = FsrRcasLoadF_0(_S5 + vec2<i32>(i32(0), i32(-1))).xyz;
    var d_0 : vec3<f32> = FsrRcasLoadF_0(_S5 + vec2<i32>(i32(-1), i32(0))).xyz;
    var e_0 : vec3<f32> = FsrRcasLoadF_0(_S5).xyz;
    var f_0 : vec3<f32> = FsrRcasLoadF_0(_S5 + vec2<i32>(i32(1), i32(0))).xyz;
    var h_0 : vec3<f32> = FsrRcasLoadF_0(_S5 + vec2<i32>(i32(0), i32(1))).xyz;
    var bR_0 : f32 = b_2.x;
    var bG_0 : f32 = b_2.y;
    var bB_0 : f32 = b_2.z;
    var dR_0 : f32 = d_0.x;
    var dG_0 : f32 = d_0.y;
    var dB_0 : f32 = d_0.z;
    var eR_0 : f32 = e_0.x;
    var eG_0 : f32 = e_0.y;
    var eB_0 : f32 = e_0.z;
    var fR_0 : f32 = f_0.x;
    var fG_0 : f32 = f_0.y;
    var fB_0 : f32 = f_0.z;
    var hR_0 : f32 = h_0.x;
    var hG_0 : f32 = h_0.y;
    var hB_0 : f32 = h_0.z;
    FsrRcasInputF_0(&(bR_0), &(bG_0), &(bB_0));
    FsrRcasInputF_0(&(dR_0), &(dG_0), &(dB_0));
    FsrRcasInputF_0(&(eR_0), &(eG_0), &(eB_0));
    FsrRcasInputF_0(&(fR_0), &(fG_0), &(fB_0));
    FsrRcasInputF_0(&(hR_0), &(hG_0), &(hB_0));
    var bL_0 : f32 = bB_0 * 0.5f + (bR_0 * 0.5f + bG_0);
    var dL_0 : f32 = dB_0 * 0.5f + (dR_0 * 0.5f + dG_0);
    var eL_0 : f32 = eB_0 * 0.5f + (eR_0 * 0.5f + eG_0);
    var fL_0 : f32 = fB_0 * 0.5f + (fR_0 * 0.5f + fG_0);
    var hL_0 : f32 = hB_0 * 0.5f + (hR_0 * 0.5f + hG_0);
    var mn4R_0 : f32 = ffxMin_0(ffxMin3_0(bR_0, dR_0, fR_0), hR_0);
    var mn4G_0 : f32 = ffxMin_0(ffxMin3_0(bG_0, dG_0, fG_0), hG_0);
    var mn4B_0 : f32 = ffxMin_0(ffxMin3_0(bB_0, dB_0, fB_0), hB_0);
    var _S6 : f32 = max(ffxMax3_0(bR_0, dR_0, fR_0), hR_0);
    var _S7 : f32 = max(ffxMax3_0(bG_0, dG_0, fG_0), hG_0);
    var _S8 : f32 = max(ffxMax3_0(bB_0, dB_0, fB_0), hB_0);
    var lowerLimiterMultiplier_0 : f32 = ffxSaturate_0(eL_0 / ffxMin_0(ffxMin3_0(bL_0, dL_0, fL_0), hL_0));
    var lobe_0 : f32 = max(-0.1875f, ffxMin_0(ffxMax3_0(max(- (mn4R_0 * ffxReciprocal_0(4.0f * _S6) * lowerLimiterMultiplier_0), (1.0f - _S6) * ffxReciprocal_0(4.0f * mn4R_0 + -4.0f)), max(- (mn4G_0 * ffxReciprocal_0(4.0f * _S7) * lowerLimiterMultiplier_0), (1.0f - _S7) * ffxReciprocal_0(4.0f * mn4G_0 + -4.0f)), max(- (mn4B_0 * ffxReciprocal_0(4.0f * _S8) * lowerLimiterMultiplier_0), (1.0f - _S8) * ffxReciprocal_0(4.0f * mn4B_0 + -4.0f))), 0.0f)) * ffxAsFloat_0(con_0.x) * (-0.5f * ffxSaturate_0(abs(0.25f * bL_0 + 0.25f * dL_0 + 0.25f * fL_0 + 0.25f * hL_0 - eL_0) * ffxApproximateReciprocalMedium_0(ffxMax3_0(ffxMax3_0(bL_0, dL_0, eL_0), fL_0, hL_0) - ffxMin3_0(ffxMin3_0(bL_0, dL_0, eL_0), fL_0, hL_0))) + 1.0f);
    var rcpL_0 : f32 = ffxApproximateReciprocalMedium_0(4.0f * lobe_0 + 1.0f);
    (*pixR_0) = (lobe_0 * bR_0 + lobe_0 * dR_0 + lobe_0 * hR_0 + lobe_0 * fR_0 + eR_0) * rcpL_0;
    (*pixG_0) = (lobe_0 * bG_0 + lobe_0 * dG_0 + lobe_0 * hG_0 + lobe_0 * fG_0 + eG_0) * rcpL_0;
    (*pixB_0) = (lobe_0 * bB_0 + lobe_0 * dB_0 + lobe_0 * hB_0 + lobe_0 * fB_0 + eB_0) * rcpL_0;
    return;
}

fn StoreUpscaledOutput_0( iPxPos_1 : vec2<u32>,  fColor_1 : vec3<f32>)
{
    textureStore((rw_upscaled_output_0), (iPxPos_1), (vec4<f32>(fColor_1, 1.0f)));
    return;
}

fn WriteUpscaledOutput_0( iPxHrPos_0 : vec2<u32>,  fUpscaledColor_0 : vec3<f32>)
{
    StoreUpscaledOutput_0(vec2<u32>(vec2<i32>(iPxHrPos_0)), fUpscaledColor_0);
    return;
}

fn CurrFilter_0( pos_0 : vec2<u32>)
{
    var c_0 : vec3<f32>;
    var _S9 : vec4<u32> = RCASConfig_0();
    var _S10 : f32 = c_0[i32(0)];
    var _S11 : f32 = c_0[i32(1)];
    var _S12 : f32 = c_0[i32(2)];
    FsrRcasF_0(&(_S10), &(_S11), &(_S12), pos_0, _S9);
    c_0[i32(0)] = _S10;
    c_0[i32(1)] = _S11;
    c_0[i32(2)] = _S12;
    var _S13 : vec3<f32> = c_0 / vec3<f32>(Exposure_0());
    c_0 = _S13;
    WriteUpscaledOutput_0(pos_0, _S13);
    return;
}

fn RCAS_0( LocalThreadId_0 : vec3<u32>,  WorkGroupId_0 : vec3<u32>,  Dtid_0 : vec3<u32>)
{
    var _S14 : vec2<u32> = ffxRemapForQuad_0(LocalThreadId_0.x) + vec2<u32>(((WorkGroupId_0.x) << (u32(4))), ((WorkGroupId_0.y) << (u32(4))));
    var gxy_0 : vec2<u32> = _S14;
    CurrFilter_0(_S14);
    var _S15 : u32 = gxy_0[i32(0)] + u32(8);
    gxy_0[i32(0)] = _S15;
    CurrFilter_0(gxy_0);
    gxy_0[i32(1)] = gxy_0[i32(1)] + u32(8);
    CurrFilter_0(gxy_0);
    gxy_0[i32(0)] = _S15 - u32(8);
    CurrFilter_0(gxy_0);
    return;
}

@compute
@workgroup_size(64, 1, 1)
fn CS(@builtin(local_invocation_id) LocalThreadId_1 : vec3<u32>, @builtin(workgroup_id) WorkGroupId_1 : vec3<u32>, @builtin(global_invocation_id) Dtid_1 : vec3<u32>)
{
    RCAS_0(LocalThreadId_1, WorkGroupId_1, Dtid_1);
    return;
}

